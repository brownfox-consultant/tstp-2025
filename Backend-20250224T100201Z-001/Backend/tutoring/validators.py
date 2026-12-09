"""
Registry of pre-booking validators.
Liveclass or other extension apps can register callables here in AppConfig.ready().
Validators are executed for ONLINE sessions after availability checks in book_one_to_one
and create_group_session.
"""

_pre_booking_validators = []


def register_pre_booking_validator(validator_fn):
    """
    Registers a callable validator_fn(**kwargs).
    The callable can raise TutoringServiceException on validation failure.
    """
    if validator_fn not in _pre_booking_validators:
        _pre_booking_validators.append(validator_fn)


def run_pre_booking_validators(**kwargs):
    """
    Runs all registered pre-booking validators with the given kwargs
    (e.g., session_type, mode, faculty, start_at, end_at, duration_minutes).
    """
    for validator in _pre_booking_validators:
        validator(**kwargs)
