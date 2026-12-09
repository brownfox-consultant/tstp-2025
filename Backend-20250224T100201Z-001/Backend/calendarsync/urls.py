from django.urls import path
from .views import (
    CalendarSyncStatusView,
    GoogleOAuthConnectView,
    GoogleOAuthCallbackView,
    GoogleOAuthDisconnectView,
    CalendarSyncSettingsView,
    CalendarSyncNowView,
    CalendarSyncAdminHealthView,
)

urlpatterns = [
    path('calendarsync/status/', CalendarSyncStatusView.as_view(), name='calendarsync-status'),
    path('calendarsync/connect/', GoogleOAuthConnectView.as_view(), name='calendarsync-connect-direct'),
    path('calendarsync/google/connect/', GoogleOAuthConnectView.as_view(), name='calendarsync-connect'),
    path('calendarsync/google/callback/', GoogleOAuthCallbackView.as_view(), name='calendarsync-callback'),
    path('calendarsync/disconnect/', GoogleOAuthDisconnectView.as_view(), name='calendarsync-disconnect-direct'),
    path('calendarsync/google/disconnect/', GoogleOAuthDisconnectView.as_view(), name='calendarsync-disconnect'),
    path('calendarsync/settings/', CalendarSyncSettingsView.as_view(), name='calendarsync-settings'),
    path('calendarsync/sync-now/', CalendarSyncNowView.as_view(), name='calendarsync-sync-now'),
    path('calendarsync/admin/health/', CalendarSyncAdminHealthView.as_view(), name='calendarsync-admin-health'),
]
