MARKERS = [
    ("**", "**", "bold"),
    ("__", "__", "italic"),
    ("~~", "~~", "strike"),
    ("||", "||", "spoiler"),
]

WRAP = {
    "bold": ("**", "**"),
    "italic": ("__", "__"),
    "underline": ("<u>", "</u>"),
    "strike": ("~~", "~~"),
    "spoiler": ("||", "||"),
    "code": ("`", "`"),
    "pre": ("`", "`"),
}

ESCAPED = set("\\*_~|`[]<")


def utf16_len(text):
    return sum(2 if ord(ch) > 0xFFFF else 1 for ch in text)


def parse_markdown(source):
    text, entities = _parse(source or "")
    return text, entities


def _append_span(out, entities, inner_text, inner_entities, kind, url=None):
    length = utf16_len(inner_text)
    if length == 0:
        return False
    offset = utf16_len("".join(out))
    entity = {"type": kind, "offset": offset, "length": length}
    if url is not None:
        entity["url"] = url
    entities.append(entity)
    for inner in inner_entities:
        shifted = dict(inner)
        shifted["offset"] = inner["offset"] + offset
        entities.append(shifted)
    out.append(inner_text)
    return True


def _parse(source):
    out = []
    entities = []
    i = 0
    n = len(source)
    while i < n:
        ch = source[i]
        if ch == "\\" and i + 1 < n:
            out.append(source[i + 1])
            i += 2
            continue
        if source.startswith("<u>", i):
            end = source.find("</u>", i + 3)
            if end > i + 3:
                inner_text, inner_entities = _parse(source[i + 3:end])
                if _append_span(out, entities, inner_text, inner_entities, "underline"):
                    i = end + 4
                    continue
        if ch == "`":
            end = source.find("`", i + 1)
            if end > i + 1:
                inner = source[i + 1:end]
                entities.append({"type": "code", "offset": utf16_len("".join(out)), "length": utf16_len(inner)})
                out.append(inner)
                i = end + 1
                continue
        if ch == "[":
            close = source.find("](", i + 1)
            if close != -1:
                paren = source.find(")", close + 2)
                if paren != -1:
                    url = source[close + 2:paren]
                    inner_text, inner_entities = _parse(source[i + 1:close])
                    if url and _append_span(out, entities, inner_text, inner_entities, "text_link", url):
                        i = paren + 1
                        continue
        matched = False
        for opener, closer, kind in MARKERS:
            if source.startswith(opener, i):
                end = source.find(closer, i + len(opener))
                if end > i + len(opener):
                    inner_text, inner_entities = _parse(source[i + len(opener):end])
                    if _append_span(out, entities, inner_text, inner_entities, kind):
                        i = end + len(closer)
                        matched = True
                        break
        if matched:
            continue
        out.append(ch)
        i += 1
    return "".join(out), entities


def _escape(text):
    return "".join("\\" + ch if ch in ESCAPED else ch for ch in text)


def _u16_to_index(text, u16_pos):
    pos = 0
    for index, ch in enumerate(text):
        if pos >= u16_pos:
            return index
        pos += 2 if ord(ch) > 0xFFFF else 1
    return len(text)


def _render(text, start, end, spans):
    inside = [sp for sp in spans if sp["start"] >= start and sp["end"] <= end and sp["end"] > sp["start"]]
    if not inside:
        return _escape(text[start:end])
    inside.sort(key=lambda sp: (sp["start"], sp["start"] - sp["end"]))
    first = inside[0]
    children = [sp for sp in inside[1:] if sp["end"] <= first["end"]]
    siblings = [sp for sp in inside[1:] if sp["start"] >= first["end"]]
    kind = first["type"]
    if kind == "text_link":
        inner = _render(text, first["start"], first["end"], children)
        wrapped = "[" + inner + "](" + first.get("url", "") + ")"
    elif kind in ("code", "pre"):
        wrapped = "`" + text[first["start"]:first["end"]] + "`"
    else:
        opener, closer = WRAP[kind]
        wrapped = opener + _render(text, first["start"], first["end"], children) + closer
    return _escape(text[start:first["start"]]) + wrapped + _render(text, first["end"], end, siblings)


def entities_to_markdown(text, entities):
    text = text or ""
    spans = []
    for entity in entities or []:
        kind = entity.get("type")
        if kind not in WRAP and kind != "text_link":
            continue
        start = _u16_to_index(text, entity["offset"])
        end = _u16_to_index(text, entity["offset"] + entity["length"])
        if end <= start:
            continue
        span = {"type": kind, "start": start, "end": end}
        if kind == "text_link":
            span["url"] = entity.get("url", "")
        spans.append(span)
    if not spans:
        return _escape(text)
    return _render(text, 0, len(text), spans)
