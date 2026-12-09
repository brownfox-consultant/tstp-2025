import re

def clean_vtt_transcript(vtt_text: str) -> str:
    """
    Cleans a WebVTT or plain text transcript into a clean, readable dialogue text.
    - Strips WEBVTT headers and metadata
    - Strips NOTE blocks
    - Strips cue timestamps (e.g. 00:00:01.000 --> 00:00:05.000 ...)
    - Strips cue identifiers (isolated numbers or IDs)
    - Replaces <v Speaker>text</v> with Speaker: text
    - Removes formatting tags like <b>, <i>, <c.color>
    - Deduplicates identical consecutive lines
    - Returns clean dialogue formatted lines
    """
    if not vtt_text:
        return ""

    # Remove BOM
    text = vtt_text.lstrip('\ufeff')

    # Normalize line breaks
    text = text.replace('\r\n', '\n').replace('\r', '\n')

    # Remove WEBVTT header and anything up to the first double newline
    text = re.sub(r'^WEBVTT.*?(?:\n\n|\Z)', '', text, flags=re.DOTALL | re.IGNORECASE)

    # Remove NOTE blocks
    text = re.sub(r'(?:^|\n)NOTE(?:\s+.*?)?(?:\n\n|\Z)', '\n\n', text, flags=re.DOTALL)

    # Remove timestamps: e.g., 00:01:23.456 --> 00:01:28.910 [align:start ...]
    text = re.sub(
        r'(?:(?:\d{2}:)?\d{2}:\d{2}[\.,]\d{3})\s+-->\s+(?:(?:\d{2}:)?\d{2}:\d{2}[\.,]\d{3})[^\n]*',
        '',
        text
    )

    # Handle voice tags: <v Speaker Name>Speech here</v> or <v Speaker Name>Speech
    def replace_v_tag(match):
        speaker = match.group(1).strip()
        body = match.group(2).strip()
        return f"{speaker}: {body}"

    text = re.sub(r'<v\s+([^>]+)>(.*?)(?:</v>|\n|$)', replace_v_tag, text, flags=re.IGNORECASE)

    # Strip any remaining HTML-like tags (e.g. <c>, <b>, </i>, <00:00:01.000>)
    text = re.sub(r'<[^>]+>', '', text)

    # Split lines and clean
    cleaned_lines = []
    prev_line = None

    for raw_line in text.split('\n'):
        line = raw_line.strip()
        if not line:
            continue
        # Skip isolated numbers (cue indices)
        if re.match(r'^\d+$', line):
            continue
        # Skip UUID cue identifiers if isolated
        if re.match(r'^[0-9a-fA-F-]{32,36}$', line):
            continue

        # Skip exact duplicate of previous line (deduplication of progressive subtitles)
        if line == prev_line:
            continue

        cleaned_lines.append(line)
        prev_line = line

    return "\n".join(cleaned_lines)


def count_transcript_words(text: str) -> int:
    """
    Counts words in a cleaned transcript text.
    """
    if not text:
        return 0
    words = re.findall(r'\b[\w\'-]+\b', text)
    return len(words)
