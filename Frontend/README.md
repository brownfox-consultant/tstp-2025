## AI question studio

The admin sidebar includes an AI question studio for generating and reviewing
drafts before adding them to the question bank. The backend uses local Ollama
by default. Install Ollama, download the model (for example,
`ollama pull qwen3:4b`), and make sure its API is available at
`http://127.0.0.1:11434`. Optional backend environment settings are
`OLLAMA_BASE_URL`, `OLLAMA_QUESTION_MODEL`, and
`OLLAMA_QUESTION_TIMEOUT` (seconds; defaults to `600`, with longer batches
allowed up to 30 minutes). Restart Django after
changing them.

Question generation runs as a Celery job so the API request can return while
Ollama works. Configure `CELERY_BROKER_URL` to point to Redis (for example,
`redis://127.0.0.1:6379/0`), apply backend migrations, and run a Celery worker
alongside Django. On Windows development machines, start it from the backend
directory with `celery -A sTest worker -l info -P solo`. The AI Studio polls
the job and can resume polling after navigation or a page refresh.
After signing back in, the studio fetches the newest generation for the
signed-in user from the backend, so logout does not discard saved drafts or
hide a persisted error. The Saved generations list lets you reopen completed drafts and
see earlier failures; completed, failed, and cancelled jobs can be removed.
Reopening the studio resumes status polling for the newest job, showing its
saved questions, current processing state, or persisted error without queueing
a new generation.
Use **Cancel generation** in the studio to stop an active or queued job.