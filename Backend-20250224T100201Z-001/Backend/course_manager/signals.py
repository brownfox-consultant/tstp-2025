import django.dispatch

# Signal sent when a student's enrollment has is_one_to_one transitioned from False to True.
# Keyword arguments sent: student, enrollment
one_to_one_enabled = django.dispatch.Signal()
