from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views import TestViewSet, ResultViewSet, PracticeTestViewSet, TestFeedbackViewSet
from .inactivity import PracticeTestInactivityAPIView

router = DefaultRouter()
router.register(r'test', TestViewSet)
router.register(r'result', ResultViewSet)
router.register(r'practice', PracticeTestViewSet)
router.register(r'test-feedback', TestFeedbackViewSet)

urlpatterns = [
    path('practice/inactivity-status/', PracticeTestInactivityAPIView.as_view(), name='practice-inactivity-status'),
    path('', include(router.urls)),
   
]
