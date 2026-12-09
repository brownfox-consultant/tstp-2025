import calendar
import datetime
from datetime import timedelta
import zoneinfo
from django.conf import settings

from .constants import (
    INVALID_RECURRENCE,
    RECURRING_MAX_HORIZON_DAYS,
    RECURRING_MAX_OCCURRENCES,
    RECURRING_MIN_OCCURRENCES,
    SERIES_RANGE_TOO_LONG,
    SERIES_TOO_FEW,
    SERIES_TOO_MANY,
)


def _localize_wall_clock(d, t, tz):
    """
    Combines date `d` and local wall-clock time `t` in `tz` (ZoneInfo),
    handling DST spring-forward (nonexistent local times) and fall-back (ambiguous times).
    Returns an aware datetime in UTC.
    """
    naive = datetime.datetime.combine(d, t)
    dt = naive.replace(tzinfo=tz, fold=0)
    # Check for nonexistent local time (spring-forward gap):
    # Converting to UTC and back to `tz` will shift the local wall clock if `naive` did not exist.
    roundtrip = dt.astimezone(datetime.timezone.utc).astimezone(tz)
    if roundtrip.replace(tzinfo=None) != naive:
        # Advance across the gap by using the roundtrip aware datetime (which lands cleanly after the transition)
        dt = roundtrip
    return dt.astimezone(datetime.timezone.utc)


def generate_occurrences(
    *,
    frequency,
    start_date,
    start_time,
    end_type,
    duration_minutes,
    weekdays=None,
    month_day=None,
    month_days=None,
    month_day_mode='SPECIFIC_DATES',
    monthly_day_policy='LAST_DAY',
    month_week_ordinal=None,
    end_date=None,
    occurrences_requested=None,
    tz_name=None,
    interval=1,
):
    """
    Pure function generating recurring session occurrences.
    Returns a list of dicts:
      [{'sequence': 1, 'date': date, 'start_at': aware_utc_dt, 'end_at': aware_utc_dt,
        'adjusted_from_day': int_or_none}, ...]
    Raises ValueError or TutoringServiceException-compatible (code, message) via RecurrenceValidationError.
    """
    from .services import TutoringServiceException

    if frequency not in ('WEEKLY', 'MONTHLY'):
        raise TutoringServiceException(INVALID_RECURRENCE, "Frequency must be WEEKLY or MONTHLY.")

    if end_type not in ('END_DATE', 'COUNT'):
        raise TutoringServiceException(INVALID_RECURRENCE, "End type must be END_DATE or COUNT.")

    month_day_mode = str(month_day_mode or 'SPECIFIC_DATES').upper()
    if month_day_mode not in ('SPECIFIC_DATES', 'LAST_DAY'):
        raise TutoringServiceException(INVALID_RECURRENCE, "month_day_mode must be SPECIFIC_DATES or LAST_DAY.")
    if frequency != 'MONTHLY' and month_day_mode == 'LAST_DAY':
        raise TutoringServiceException(INVALID_RECURRENCE, "LAST_DAY mode requires MONTHLY frequency.")
    monthly_day_policy = str(monthly_day_policy or 'LAST_DAY').upper()
    if monthly_day_policy not in ('LAST_DAY', 'SKIP'):
        raise TutoringServiceException(INVALID_RECURRENCE, "monthly_day_policy must be LAST_DAY or SKIP.")

    if not isinstance(start_date, datetime.date) or isinstance(start_date, datetime.datetime):
        raise TutoringServiceException(INVALID_RECURRENCE, "Valid start_date is required.")

    if not isinstance(start_time, datetime.time):
        raise TutoringServiceException(INVALID_RECURRENCE, "Valid start_time is required.")

    try:
        dur_mins = int(duration_minutes)
        if dur_mins <= 0:
            raise ValueError()
    except (TypeError, ValueError):
        raise TutoringServiceException(INVALID_RECURRENCE, "Duration must be a positive integer.")

    month_ord_int = None
    month_days_int = []
    if frequency == 'WEEKLY':
        if not weekdays or not isinstance(weekdays, (list, tuple, set)):
            raise TutoringServiceException(INVALID_RECURRENCE, "At least one weekday (0-6) is required for WEEKLY recurrence.")
        clean_weekdays = sorted({int(w) for w in weekdays})
        if any(w < 0 or w > 6 for w in clean_weekdays):
            raise TutoringServiceException(INVALID_RECURRENCE, "Weekdays must be integers between 0 (Monday) and 6 (Sunday).")
        weekdays_set = set(clean_weekdays)
    elif month_week_ordinal is not None:
        if month_day_mode == 'LAST_DAY':
            raise TutoringServiceException(INVALID_RECURRENCE, "LAST_DAY mode cannot be combined with month_week_ordinal.")
        try:
            month_ord_int = int(month_week_ordinal)
        except (TypeError, ValueError):
            raise TutoringServiceException(INVALID_RECURRENCE, "month_week_ordinal must be 1, 2, 3, 4, or -1.")
        if month_ord_int not in (1, 2, 3, 4, -1):
            raise TutoringServiceException(INVALID_RECURRENCE, "month_week_ordinal must be 1, 2, 3, 4, or -1.")
        if not weekdays or not isinstance(weekdays, (list, tuple, set)):
            raise TutoringServiceException(INVALID_RECURRENCE, "At least one weekday (0-6) is required for monthly day-of-week recurrence.")
        clean_weekdays = sorted({int(w) for w in weekdays})
        if any(w < 0 or w > 6 for w in clean_weekdays):
            raise TutoringServiceException(INVALID_RECURRENCE, "Weekdays must be integers between 0 (Monday) and 6 (Sunday).")
        weekdays_set = set(clean_weekdays)
    elif month_day_mode == 'LAST_DAY':
        month_days_int = []
    else:
        raw_month_days = month_days or ([month_day] if month_day is not None else [])
        if not isinstance(raw_month_days, (list, tuple, set)):
            raise TutoringServiceException(INVALID_RECURRENCE, "month_days must be a list of days between 1 and 31.")
        if not raw_month_days:
            raise TutoringServiceException(INVALID_RECURRENCE, "At least one month_day (1-31) is required for MONTHLY recurrence.")
        try:
            month_days_int = sorted({int(day) for day in raw_month_days})
        except (TypeError, ValueError):
            raise TutoringServiceException(INVALID_RECURRENCE, "month_days must contain integers between 1 and 31.")
        if any(day < 1 or day > 31 for day in month_days_int):
            raise TutoringServiceException(INVALID_RECURRENCE, "month_days must contain values between 1 and 31.")

    if end_type == 'END_DATE':
        if not isinstance(end_date, datetime.date) or isinstance(end_date, datetime.datetime):
            raise TutoringServiceException(INVALID_RECURRENCE, "Please select an end date.")
        if end_date < start_date:
            raise TutoringServiceException(INVALID_RECURRENCE, "end_date cannot be earlier than start_date.")
        if (end_date - start_date).days > RECURRING_MAX_HORIZON_DAYS:
            raise TutoringServiceException(
                SERIES_RANGE_TOO_LONG,
                f"Recurring series range cannot exceed {RECURRING_MAX_HORIZON_DAYS} days."
            )
    else:
        if occurrences_requested is None:
            raise TutoringServiceException(INVALID_RECURRENCE, "occurrences_requested is required when end_type is COUNT.")
        try:
            count_req = int(occurrences_requested)
        except (TypeError, ValueError):
            raise TutoringServiceException(INVALID_RECURRENCE, "occurrences_requested must be an integer.")
        if count_req < RECURRING_MIN_OCCURRENCES:
            raise TutoringServiceException(
                SERIES_TOO_FEW,
                f"A recurring series must have at least {RECURRING_MIN_OCCURRENCES} occurrences."
            )
        if count_req > RECURRING_MAX_OCCURRENCES:
            raise TutoringServiceException(
                SERIES_TOO_MANY,
                f"A recurring series cannot exceed {RECURRING_MAX_OCCURRENCES} occurrences."
            )

    resolved_tz_name = tz_name or getattr(settings, 'TIME_ZONE', 'UTC')
    try:
        tz = zoneinfo.ZoneInfo(str(resolved_tz_name))
    except Exception:
        tz = datetime.timezone.utc

    horizon_limit_date = start_date + timedelta(days=RECURRING_MAX_HORIZON_DAYS)
    matched_dates = []
    adjusted_from_days = {}

    if frequency == 'WEEKLY':
        try:
            day_step = max(1, int(interval or 1))
        except (TypeError, ValueError):
            raise TutoringServiceException(INVALID_RECURRENCE, "Interval must be a positive integer.")
        is_daily_all_days = sorted(weekdays_set) == [0, 1, 2, 3, 4, 5, 6]
        limit_date = end_date if end_type == 'END_DATE' else horizon_limit_date
        cur = start_date
        while cur <= limit_date:
            if is_daily_all_days or cur.weekday() in weekdays_set:
                matched_dates.append(cur)
                adjusted_from_days[cur] = None
                if end_type == 'COUNT' and len(matched_dates) >= count_req:
                    break
                if len(matched_dates) > RECURRING_MAX_OCCURRENCES:
                    raise TutoringServiceException(
                        SERIES_TOO_MANY,
                        f"Generated occurrences exceed the maximum of {RECURRING_MAX_OCCURRENCES}."
                    )
            cur += timedelta(days=day_step if is_daily_all_days else 1)
    else:
        y, m = start_date.year, start_date.month
        while True:
            last_day = calendar.monthrange(y, m)[1]
            if month_ord_int is not None:
                cand_dates = []
                for wd in sorted(weekdays_set):
                    matching = [
                        datetime.date(y, m, day)
                        for day in range(1, last_day + 1)
                        if datetime.date(y, m, day).weekday() == wd
                    ]
                    if month_ord_int == -1 and matching:
                        cand_dates.append(matching[-1])
                    elif 1 <= month_ord_int <= len(matching):
                        cand_dates.append(matching[month_ord_int - 1])
                month_candidates = {candidate: None for candidate in cand_dates}
            elif month_day_mode == 'LAST_DAY':
                month_candidates = {datetime.date(y, m, last_day): None}
            else:
                month_candidates = {}
                for intended_day in month_days_int:
                    if intended_day <= last_day:
                        candidate = datetime.date(y, m, intended_day)
                        adjusted_from_day = None
                    elif monthly_day_policy == 'SKIP':
                        continue
                    else:
                        candidate = datetime.date(y, m, last_day)
                        adjusted_from_day = intended_day

                    previous_adjustment = month_candidates.get(candidate)
                    if candidate not in month_candidates:
                        month_candidates[candidate] = adjusted_from_day
                    elif adjusted_from_day is not None:
                        month_candidates[candidate] = max(
                            previous_adjustment or 0,
                            adjusted_from_day,
                        )

            stop_loop = False
            for cand_date in sorted(month_candidates):
                if cand_date < start_date:
                    continue
                if end_type == 'END_DATE':
                    if cand_date > end_date:
                        stop_loop = True
                        break
                elif cand_date > horizon_limit_date:
                    raise TutoringServiceException(
                        SERIES_RANGE_TOO_LONG,
                        f"Requested {count_req} monthly occurrences exceed the {RECURRING_MAX_HORIZON_DAYS}-day horizon."
                    )

                if cand_date not in adjusted_from_days:
                    matched_dates.append(cand_date)
                    adjusted_from_days[cand_date] = month_candidates[cand_date]
                elif month_candidates[cand_date] is not None:
                    adjusted_from_days[cand_date] = max(
                        adjusted_from_days[cand_date] or 0,
                        month_candidates[cand_date],
                    )
                if end_type == 'COUNT' and len(matched_dates) >= count_req:
                    stop_loop = True
                    break
                if len(matched_dates) > RECURRING_MAX_OCCURRENCES:
                    raise TutoringServiceException(
                        SERIES_TOO_MANY,
                        f"Generated occurrences exceed the maximum of {RECURRING_MAX_OCCURRENCES}."
                    )
            if stop_loop:
                break

            m += 1
            if m > 12:
                m = 1
                y += 1

    matched_dates.sort()

    if len(matched_dates) < RECURRING_MIN_OCCURRENCES:
        raise TutoringServiceException(
            SERIES_TOO_FEW,
            f"A recurring series must generate at least {RECURRING_MIN_OCCURRENCES} occurrences (got {len(matched_dates)})."
        )

    if len(matched_dates) > RECURRING_MAX_OCCURRENCES:
        raise TutoringServiceException(
            SERIES_TOO_MANY,
            f"A recurring series cannot exceed {RECURRING_MAX_OCCURRENCES} occurrences."
        )

    if (matched_dates[-1] - start_date).days > RECURRING_MAX_HORIZON_DAYS:
        raise TutoringServiceException(
            SERIES_RANGE_TOO_LONG,
            f"Series span exceeds {RECURRING_MAX_HORIZON_DAYS} days."
        )

    occurrences = []
    for idx, d in enumerate(matched_dates, start=1):
        start_at = _localize_wall_clock(d, start_time, tz)
        end_at = start_at + timedelta(minutes=dur_mins)
        occurrences.append({
            'sequence': idx,
            'date': d,
            'start_at': start_at,
            'end_at': end_at,
            'adjusted_from_day': adjusted_from_days.get(d),
        })

    return occurrences
