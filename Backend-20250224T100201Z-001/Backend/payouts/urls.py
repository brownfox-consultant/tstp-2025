from django.urls import path
from .views import (
    AdminPayoutListView,
    AdminPayoutDetailView,
    AdminPayoutPayView,
    AdminPayoutUndoPayView,
    AdminPayoutMidwayPayView,
    AdminPayoutLedgerView,
    AdminPayoutTransactionsView,
    AdminPayoutAdjustView,
    AdminPayoutRatesView,
    AdminPendingPayoutsCountView,
    FacultyMyPayoutsListView,
    FacultyMyPayoutDetailView,
    FacultyApprovePayoutView,
    FacultyMyLedgerView,
    SecureProofDownloadView,
    SecureTransactionProofDownloadView,
)
from .export_views import AdminPayoutExportView

urlpatterns = [
    # Admin endpoints
    path('admin/', AdminPayoutListView.as_view(), name='admin-payouts-list'),
    path('admin/pending-count/', AdminPendingPayoutsCountView.as_view(), name='admin-payouts-pending-count'),
    path('admin/rates/', AdminPayoutRatesView.as_view(), name='admin-payouts-rates'),
    path('admin/export/', AdminPayoutExportView.as_view(), name='admin-payouts-export'),
    path('admin/ledger/', AdminPayoutLedgerView.as_view(), name='admin-payouts-ledger'),
    path('admin/<int:pk>/', AdminPayoutDetailView.as_view(), name='admin-payouts-detail'),
    path('admin/<int:pk>/pay/', AdminPayoutPayView.as_view(), name='admin-payouts-pay'),
    path('admin/<int:pk>/midway-pay/', AdminPayoutMidwayPayView.as_view(), name='admin-payouts-midway-pay'),
    path('admin/<int:pk>/transactions/', AdminPayoutTransactionsView.as_view(), name='admin-payouts-transactions'),
    path('admin/<int:pk>/undo-pay/', AdminPayoutUndoPayView.as_view(), name='admin-payouts-undo-pay'),
    path('admin/<int:pk>/adjust/', AdminPayoutAdjustView.as_view(), name='admin-payouts-adjust'),

    # Faculty endpoints
    path('faculty/', FacultyMyPayoutsListView.as_view(), name='faculty-payouts-list'),
    path('faculty/ledger/', FacultyMyLedgerView.as_view(), name='faculty-payouts-ledger'),
    path('faculty/<int:pk>/', FacultyMyPayoutDetailView.as_view(), name='faculty-payouts-detail'),
    path('faculty/<int:pk>/approve/', FacultyApprovePayoutView.as_view(), name='faculty-payouts-approve'),

    # Secure proof download (admin or faculty owner)
    path('<int:pk>/proof/', SecureProofDownloadView.as_view(), name='payout-proof-download'),
    path('transactions/<int:pk>/proof/', SecureTransactionProofDownloadView.as_view(), name='transaction-proof-download'),
]

