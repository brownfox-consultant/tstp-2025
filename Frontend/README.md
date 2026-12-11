## AI question studio

The admin sidebar includes an AI question studio for generating and reviewing
drafts before adding them to the question bank. Configure `OPENAI_API_KEY` in
the backend environment and restart the backend. `OPENAI_QUESTION_MODEL` is
optional and defaults to `gpt-4o-mini`. The OpenAI API account must have
available quota and billing configured. Prompts and uploaded text are sent to OpenAI; do not
include sensitive information.