from django.urls import path, include
from rest_framework.routers import DefaultRouter

from .views import TestViewSet, ResultViewSet, PracticeTestViewSet, TestFeedbackViewSet
from .inactivity import PracticeTestInactivityAPIView
from .topic_insights import StudentDashboardTopicInsightsAPIView

router = DefaultRouter()
router.register(r'test', TestViewSet)
router.register(r'result', ResultViewSet)
router.register(r'practice', PracticeTestViewSet)
router.register(r'test-feedback', TestFeedbackViewSet)

urlpatterns = [
    path('practice/inactivity-status/', PracticeTestInactivityAPIView.as_view(), name='practice-inactivity-status'),
    path('result/dashboard-topic-insights/', StudentDashboardTopicInsightsAPIView.as_view(), name='dashboard-topic-insights'),
    path('', include(router.urls)),
   
]
