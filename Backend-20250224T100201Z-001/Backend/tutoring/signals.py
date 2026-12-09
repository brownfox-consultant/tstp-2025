from django.dispatch import Signal

# Sent through transaction.on_commit after a session is successfully booked or created
session_scheduled = Signal()

# Sent through transaction.on_commit after a session is successfully cancelled
session_cancelled = Signal()

# Sent through transaction.on_commit after a session is rescheduled
session_rescheduled = Signal()

# Sent through transaction.on_commit after a participant is added to a session
participant_added = Signal()

# Sent through transaction.on_commit after a participant is removed from a session
participant_removed = Signal()

# Sent through transaction.on_commit for general session changes (e.g. zoom_ready)
session_changed = Signal()

# Sent through transaction.on_commit when a session request is created (args: request, actor, event_id)
session_request_created = Signal()

# Sent through transaction.on_commit when a session request is decided (args: request, actor, decision, event_id)
session_request_decided = Signal()

# Module K: Series-level signals sent through transaction.on_commit
series_created = Signal()
series_updated = Signal()
series_cancelled = Signal()

