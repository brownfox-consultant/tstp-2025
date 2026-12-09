import os
from django.conf import settings
from django.core.files.storage import FileSystemStorage

private_storage = FileSystemStorage(
    location=getattr(settings, 'PRIVATE_MEDIA_ROOT', os.path.join(settings.BASE_DIR, 'private_media'))
)

