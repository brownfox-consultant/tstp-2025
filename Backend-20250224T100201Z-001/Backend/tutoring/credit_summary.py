import logging
from datetime import datetime, time
from zoneinfo import ZoneInfo

from django.conf import settings
from django.utils import timezone

from .models import CreditLedger

logger = logging.getLogger(__name__)

PERIOD_CURRENT_CYCLE = "CURRENT_CYCLE"
PERIOD_THIS_MONTH = "THIS_MONTH"
PERIOD_LAST_3_MONTHS = "LAST_3_MONTHS"
PERIOD_THIS_YEAR = "THIS_YEAR"
PERIOD_ALL_TIME = "ALL_TIME"

VALID_PERIODS = {
    PERIOD_CURRENT_CYCLE,
    PERIOD_THIS_MONTH,
    PERIOD_LAST_3_MONTHS,
    PERIOD_THIS_YEAR,
    PERIOD_ALL_TIME,
}

ENTRY_TYPE_CATEGORY = {
    CreditLedger.OPENING: "ADDED",
    CreditLedger.PURCHASE: "ADDED",
    CreditLedger.ADMIN_ADJUSTMENT: "ADJUSTMENT",
    CreditLedger.SESSION_CHARGE: "USED",
    CreditLedger.REFUND: "REFUND",
}


def get_institute_tz():
    tz_name = getattr(settings, "TIME_ZONE", "Asia/Kolkata") or "Asia/Kolkata"
    return ZoneInfo(tz_name)


def map_entry_category(entry_type):
    category = ENTRY_TYPE_CATEGORY.get(entry_type)
    if category is None:
        logger.error("Unmapped CreditLedger entry_type encountered: %r", entry_type)
    return category


def _load_ordered_entries(student, preloaded_entries=None):
    if preloaded_entries is not None:
        return sorted(list(preloaded_entries), key=lambda e: (e.created_at, e.id))
    return list(CreditLedger.objects.filter(student=student).order_by("created_at", "id"))


def find_cycle_start_indices(ordered_entries):
    """
    Returns sorted indices in ordered_entries where each cycle begins.
    Only ADDED entries (OPENING, PURCHASE) start a cycle; ADMIN_ADJUSTMENT
    (including Bonus) and REFUND never start a cycle.
    Adjacent ADDED entries with the exact same created_at are grouped as one
    top-up starting at the earliest of them.
    """
    cycle_starts = []
    last_added_ts = None
    for idx, entry in enumerate(ordered_entries):
        if map_entry_category(entry.entry_type) == "ADDED":
            if last_added_ts is None or entry.created_at != last_added_ts:
                cycle_starts.append(idx)
                last_added_ts = entry.created_at
    return cycle_starts


def _compute_percentages(total, net_used, remaining):
    if total <= 0:
        return 0.0, 0.0
    raw_used_pct = (net_used / float(total)) * 100.0
    clamped_used = max(0.0, min(100.0, raw_used_pct))
    used_pct = round(clamped_used, 1)
    remaining_pct = round(100.0 - used_pct, 1)
    return used_pct, remaining_pct


def _summarize_slice(ordered_entries, start_idx, end_idx, opening_override=None):
    if opening_override is not None:
        opening = opening_override
    else:
        opening = sum(e.amount for e in ordered_entries[:start_idx])

    added = 0
    adjustments = 0
    used = 0
    refunded = 0
    window_signed_sum = 0
    unmapped_types = []

    for entry in ordered_entries[start_idx:end_idx]:
        amt = int(entry.amount or 0)
        window_signed_sum += amt
        category = map_entry_category(entry.entry_type)
        if category == "ADDED":
            added += amt
        elif category == "ADJUSTMENT":
            adjustments += amt
        elif category == "USED":
            if amt > 0:
                logger.error(
                    "Unexpected positive amount %s on SESSION_CHARGE entry id=%s",
                    amt,
                    getattr(entry, "id", None),
                )
                used -= amt
            else:
                used += abs(amt)
        elif category == "REFUND":
            refunded += amt
        else:
            unmapped_types.append(entry.entry_type)

    total = opening + added + adjustments
    net_used = used - refunded
    remaining = total - net_used
    expected_balance_at_end = opening + window_signed_sum

    if remaining != expected_balance_at_end:
        logger.error(
            "Credit summary balance mismatch: remaining=%s vs ledger_balance=%s (unmapped=%s)",
            remaining,
            expected_balance_at_end,
            unmapped_types,
        )

    used_pct, remaining_pct = _compute_percentages(total, net_used, remaining)

    return {
        "opening": opening,
        "added": added,
        "adjustments": adjustments,
        "used": used,
        "refunded": refunded,
        "total": total,
        "net_used": net_used,
        "consumed": net_used,
        "remaining": remaining,
        "used_pct": used_pct,
        "remaining_pct": remaining_pct,
        "balance_verified": remaining == expected_balance_at_end,
    }


def summarize_credits(student, window_start=None, window_end=None, *, preloaded_entries=None):
    """
    Pure shared summary calculator for a student's ledger over [window_start, window_end].
    - opening: ledger balance strictly before window_start (0 if window_start is None).
    - total = opening + added + adjustments
    - net_used = used - refunded
    - remaining = total - net_used (verified against running ledger balance at window_end)
    """
    ordered_entries = _load_ordered_entries(student, preloaded_entries=preloaded_entries)

    if window_start is None:
        start_idx = 0
    else:
        start_idx = len(ordered_entries)
        for idx, entry in enumerate(ordered_entries):
            if entry.created_at >= window_start:
                start_idx = idx
                break

    if window_end is None:
        end_idx = len(ordered_entries)
    else:
        end_idx = start_idx
        for idx in range(start_idx, len(ordered_entries)):
            if ordered_entries[idx].created_at <= window_end:
                end_idx = idx + 1
            else:
                break

    summary = _summarize_slice(ordered_entries, start_idx, end_idx)
    summary["window_start"] = window_start.isoformat() if window_start else None
    summary["window_end"] = window_end.isoformat() if window_end else None
    return summary


def _subtract_calendar_months(local_dt, months_back):
    year = local_dt.year
    month = local_dt.month - months_back
    while month <= 0:
        month += 12
        year -= 1
    # Clamp day to valid days in target month
    import calendar
    max_day = calendar.monthrange(year, month)[1]
    day = min(local_dt.day, max_day)
    return local_dt.replace(year=year, month=month, day=day, hour=0, minute=0, second=0, microsecond=0)


def get_student_credit_summary(student, period=PERIOD_CURRENT_CYCLE, *, now=None, preloaded_entries=None):
    normalized_period = (period or PERIOD_CURRENT_CYCLE).strip().upper()
    if normalized_period not in VALID_PERIODS:
        raise ValueError(f"Unsupported credit summary period: {period}")

    ordered_entries = _load_ordered_entries(student, preloaded_entries=preloaded_entries)
    tz = get_institute_tz()
    ref_now = now or timezone.now()
    if timezone.is_naive(ref_now):
        ref_now = timezone.make_aware(ref_now, tz)
    now_local = timezone.localtime(ref_now, tz)

    cycle_starts = find_cycle_start_indices(ordered_entries)
    previous_cycle_count = max(0, len(cycle_starts) - 1)
    effective_period = normalized_period

    if normalized_period == PERIOD_CURRENT_CYCLE:
        if cycle_starts:
            start_idx = cycle_starts[-1]
            start_dt_local = timezone.localtime(ordered_entries[start_idx].created_at, tz)
            end_idx = len(ordered_entries)
            if now is not None:
                end_idx = start_idx
                for idx in range(start_idx, len(ordered_entries)):
                    if ordered_entries[idx].created_at <= ref_now:
                        end_idx = idx + 1
                    else:
                        break
            summary = _summarize_slice(ordered_entries, start_idx, end_idx)
            summary["window_start"] = start_dt_local.isoformat()
            summary["window_end"] = now_local.isoformat() if now is not None else None
            period_label = f"Current cycle since {start_dt_local.strftime('%d %b %Y')}"
            start_date = start_dt_local.date().isoformat()
        else:
            effective_period = PERIOD_ALL_TIME
            summary = summarize_credits(student, None, ref_now if now is not None else None, preloaded_entries=ordered_entries)
            if ordered_entries:
                first_local = timezone.localtime(ordered_entries[0].created_at, tz)
                start_date = first_local.date().isoformat()
                period_label = f"All time (no top-up cycle, since {first_local.strftime('%d %b %Y')})"
            else:
                start_date = None
                period_label = "All time"
    elif normalized_period == PERIOD_ALL_TIME:
        summary = summarize_credits(student, None, ref_now if now is not None else None, preloaded_entries=ordered_entries)
        if ordered_entries:
            first_local = timezone.localtime(ordered_entries[0].created_at, tz)
            start_date = first_local.date().isoformat()
            period_label = f"All time since {first_local.strftime('%d %b %Y')}"
        else:
            start_date = None
            period_label = "All time"
    else:
        if normalized_period == PERIOD_THIS_MONTH:
            w_start_local = now_local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
            label_prefix = "This month"
        elif normalized_period == PERIOD_LAST_3_MONTHS:
            w_start_local = _subtract_calendar_months(now_local, 3)
            label_prefix = "Last 3 months"
        else:  # PERIOD_THIS_YEAR
            w_start_local = now_local.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
            label_prefix = "This year"

        w_end = ref_now if now is not None else None
        summary = summarize_credits(student, w_start_local, w_end, preloaded_entries=ordered_entries)
        start_date = w_start_local.date().isoformat()
        period_label = f"{label_prefix} (since {w_start_local.strftime('%d %b %Y')})"

    summary.update({
        "period": normalized_period,
        "effective_period": effective_period,
        "period_label": period_label,
        "start_date": start_date,
        "previous_cycles_count": previous_cycle_count,
        # Backwards-compatible summary aliases
        "total_allocated": summary["total"],
        "total_consumed": summary["net_used"],
        "remaining_balance": summary["remaining"],
        "utilization_rate": summary["used_pct"],
    })
    return summary


def get_previous_credit_cycles(student, *, preloaded_entries=None):
    """
    Computes all completed previous cycles in a single chronological pass over the ledger.
    Each cycle runs from one ADDED top-up up to (just before) the next ADDED top-up.
    Returned newest-first.
    """
    ordered_entries = _load_ordered_entries(student, preloaded_entries=preloaded_entries)
    cycle_starts = find_cycle_start_indices(ordered_entries)
    if len(cycle_starts) <= 1:
        return []

    tz = get_institute_tz()

    # Precompute prefix balances in O(N) once
    prefix_balances = [0]
    running = 0
    for entry in ordered_entries:
        running += int(entry.amount or 0)
        prefix_balances.append(running)

    cycles = []
    # Completed cycles are indices 0 .. len(cycle_starts)-2
    for pos in range(len(cycle_starts) - 1):
        start_idx = cycle_starts[pos]
        end_idx = cycle_starts[pos + 1]
        opening = prefix_balances[start_idx]
        cycle_stats = _summarize_slice(
            ordered_entries,
            start_idx,
            end_idx,
            opening_override=opening,
        )
        start_local = timezone.localtime(ordered_entries[start_idx].created_at, tz)
        end_local = timezone.localtime(ordered_entries[end_idx - 1].created_at, tz)
        next_start_local = timezone.localtime(ordered_entries[end_idx].created_at, tz)

        cycles.append({
            "cycle_number": pos + 1,
            "start_at": start_local.isoformat(),
            "end_at": end_local.isoformat(),
            "next_cycle_start_at": next_start_local.isoformat(),
            "start_date": start_local.date().isoformat(),
            "end_date": end_local.date().isoformat(),
            "opening": cycle_stats["opening"],
            "added": cycle_stats["added"],
            "adjustments": cycle_stats["adjustments"],
            "total": cycle_stats["total"],
            "used": cycle_stats["used"],
            "refunded": cycle_stats["refunded"],
            "net_used": cycle_stats["net_used"],
            "closing_balance": cycle_stats["remaining"],
            "used_pct": cycle_stats["used_pct"],
            "remaining_pct": cycle_stats["remaining_pct"],
            "entry_count": end_idx - start_idx,
        })

    cycles.reverse()
    return cycles
