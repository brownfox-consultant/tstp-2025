import os
from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.utils import timezone


def get_private_media_root():
    return getattr(settings, 'PRIVATE_MEDIA_ROOT', os.path.join(settings.BASE_DIR, 'private_media'))


class PrivateFileSystemStorage(FileSystemStorage):
    """
    Local storage outside static and public media URLs.
    Files stored here cannot be accessed directly via public HTTP URLs.
    """
    def __init__(self, *args, **kwargs):
        kwargs.setdefault('location', get_private_media_root())
        kwargs.setdefault('base_url', None)  # None prevents direct URL generation
        super().__init__(*args, **kwargs)


def get_private_storage():
    storage_type = getattr(settings, 'LIVECLASS_STORAGE', 'local').lower()
    if storage_type == 's3':
        # pyrefly: ignore[missing-import]
        from storages.backends.s3boto3 import S3Boto3Storage

        class PrivateS3Storage(S3Boto3Storage):
            default_acl = 'private'
            custom_domain = False
            querystring_auth = True
            file_overwrite = False

        return PrivateS3Storage()
    return PrivateFileSystemStorage()


def recording_upload_path(instance, filename):
    now = timezone.now()
    ext = 'mp4' if instance.file_type == 'VIDEO' else 'vtt'
    return f"liveclass/recordings/{now.strftime('%Y/%m')}/session_{instance.session_id}/{instance.zoom_file_id}.{ext}"
