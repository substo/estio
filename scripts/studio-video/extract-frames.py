"""Find slide states, group repeat appearances, and OCR one frame per visual match."""
import hashlib
import json
import math
import os
import platform
import re
import subprocess
import stat
import sys
import tempfile
import time
import unicodedata
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher
from pathlib import Path

import numpy as np

WIDTH = 192
HEIGHT = 108
FPS = 2
FFMPEG = os.environ.get("STUDIO_FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("STUDIO_FFPROBE", "ffprobe")
TESSERACT = os.environ.get("STUDIO_TESSERACT", "tesseract")
PROGRESS_FILE = os.environ.get("STUDIO_PROGRESS_FILE")
SLIDE_MEDIA = os.environ.get("STUDIO_SLIDE_MEDIA")
SLIDE_LIMIT = int(os.environ.get("STUDIO_SLIDE_LIMIT", "120"))
VISION_CACHE = os.environ.get("STUDIO_VISION_CACHE")
ANIMATED_TILE = 0.03
REVEAL_GAP = 4.01
REVEAL_RATIO = 2


def progress(phase, percent, detail):
    if PROGRESS_FILE:
        if SLIDE_MEDIA:
            detail = f"{detail} · {SLIDE_MEDIA}"
        try:
            Path(PROGRESS_FILE).write_text(json.dumps({"phase": phase, "percent": int(percent), "detail": detail}))
        except OSError:
            pass


def run(args, timeout=240, **kwargs):
    return subprocess.run(args, check=True, capture_output=True, timeout=timeout, **kwargs)


def decode(video, args, timeout, seek=None):
    # VideoToolbox is selected per input. In particular older Apple Silicon
    # falls back to software when the cached rendition is AV1.
    command = [FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-threads", "4", "-filter_threads", "2"]
    if sys.platform == "darwin":
        command += ["-hwaccel", "auto"]
    if seek is not None:
        command += ["-ss", str(seek)]
    return run(command + ["-i", str(video), "-map", "0:v:0", "-an"] + args, timeout=timeout)


def scan(video, output, length):
    path = output / "scan.gray"
    try:
        # Keep these samples on disk. A two-hour scan can exceed 280 MiB.
        decode(video, ["-vf", f"fps={FPS},scale={WIDTH}:{HEIGHT}:flags=area,format=gray",
                       "-frames:v", str(math.ceil(length * FPS)), "-f", "rawvideo", str(path)], 900)
        count = path.stat().st_size // (WIDTH * HEIGHT)
        if not count:
            raise ValueError("Video has no frames")
        samples = np.memmap(path, dtype=np.uint8, mode="r", shape=(count, HEIGHT, WIDTH))
        return samples
    finally:
        path.unlink(missing_ok=True)


def tiles(image):
    return image.reshape(9, 12, 12, 16).swapaxes(1, 2)


def motion_mask(activity):
    # Mask tiles of persistent motion only in a compact edge strip. Widespread
    # motion is kept visible, so a moving full-screen presenter is not a match.
    active = activity >= 0.13
    mask = np.ones((9, 12), dtype=bool)
    regions = [(slice(None), slice(0, 3)), (slice(None), slice(-3, None)),
               (slice(0, 3), slice(None)), (slice(-3, None), slice(None))]
    region = max(regions, key=lambda r: int(active[r].sum()))
    moving = int(active[region].sum())
    if moving >= 2 and moving >= 0.75 * active.sum():
        mask[region] = ~active[region]
        # Include the static edge of the inset as well as sub-tile camera motion.
        rows, cols = np.where(~mask)
        top, bottom = max(0, rows.min() - 1), min(9, rows.max() + 2)
        left, right = max(0, cols.min() - 1), min(12, cols.max() + 2)
        padded = np.ones_like(mask)
        padded[top:bottom, left:right] = False
        mask[region] &= padded[region]
    return mask


def changes(a, b):
    return np.abs(np.subtract(a, b, dtype=np.int16))


def state_candidates(samples, length):
    count = len(samples)
    movement = np.zeros((count, 9, 12), dtype=np.float32)
    cuts = [0]
    for index in range(1, count):
        delta = changes(samples[index - 1], samples[index])
        movement[index] = (tiles(delta) > 16).mean(axis=(2, 3))
        if (delta > 22).mean() > 0.40 and delta.mean() > 24:
            cuts.append(index)
    candidates = []
    for first, last in zip(cuts, cuts[1:] + [count]):
        if last - first < FPS:
            continue
        activity = (movement[first + 1:last] > 0.055).mean(axis=0)
        mask = motion_mask(activity)
        broad_motion = float((activity[mask] >= 0.16).mean())
        whiteboard = max((samples[index] > 220).mean() for index in range(first, last, FPS)) > 0.62
        if broad_motion >= 0.21 and not whiteboard:
            continue
        start = first
        baseline = first
        cut = True
        for index in range(first + 1, last):
            delta = tiles(changes(samples[baseline], samples[index]))[mask]
            changed = np.max((delta > 15).mean(axis=(1, 2))) >= 0.04
            quiet = index + 1 < last and np.quantile(movement[index + 1][mask], 0.90) < 0.06
            if changed and quiet:
                if index > start + 1:
                    candidates.append(make_candidate(samples, start, index, mask, broad_motion, length,
                                                     movement, cut))
                    cut = False
                start = baseline = index
        if last > start + 1:
            candidates.append(make_candidate(samples, start, last, mask, broad_motion, length, movement, cut))
    return candidates


def make_candidate(samples, start, end, mask, broad_motion, length, movement=None, cut=True):
    index = min(end - 1, start + max(1, min(5, (end - start) // 2)))
    image = tiles(samples[index]).reshape(108, 192).copy()
    # Tiles that keep moving while this state is on screen (a presenter, a
    # looping graphic) are not slide content. Reveal checks ignore them; a
    # build step that has already settled leaves its tiles quiet.
    animated = np.zeros(108, dtype=bool)
    if movement is not None and end - start > 1:
        animated = (movement[start + 1:end].mean(axis=0) >= ANIMATED_TILE).reshape(-1)
    return {"index": index, "image": image, "mask": mask.reshape(-1), "motion": broad_motion,
            "animated": animated, "cut": cut, "start": start / FPS, "end": min(end / FPS, length)}


def visual_distance(a, b):
    mask = a["mask"] & b["mask"]
    if mask.sum() < 62:
        return 1, 1
    delta = changes(a["image"][mask], b["image"][mask])
    return float((delta > 12).mean()), float((delta > 16).mean(axis=1).max())


def rendered_pixels(image):
    return image.reshape(9, 12, 12, 16).swapaxes(1, 2).reshape(HEIGHT, WIDTH)


def cursor_motion(delta):
    """Two tiny opposite-signed marks are consistent with a moving pointer."""
    signed = rendered_pixels(delta)
    positive = np.argwhere(signed > 22)
    negative = np.argwhere(signed < -22)
    if not (1 <= len(positive) <= 5 and 1 <= len(negative) <= 5):
        return False
    return (np.ptp(positive, axis=0).max() <= 2 and np.ptp(negative, axis=0).max() <= 2
            and np.abs(positive.mean(axis=0) - negative.mean(axis=0)).max() >= 2)


def expand_tiles(flags):
    return np.repeat(np.repeat(np.asarray(flags).reshape(9, 12), 12, axis=0), 16, axis=1)


def reveal_metrics(a, b):
    """Describe b as additions to a. Returns (ink_a, removed, added) in scan pixels.

    A pixel that is content in a but differs in b is "removed" (it was
    replaced, not revealed); a changed pixel that was background in a is
    "added". Presenter/camera tiles, which move through both states, count as
    neither; a tile that only moves in one state may be new content arriving
    or content that was replaced, so it still counts.
    """
    seen = a["mask"] & b["mask"]
    both = a["animated"] & b["animated"]
    if (seen & ~both).sum() < 40:
        return None
    visible = expand_tiles(seen & ~both)
    first, second = rendered_pixels(a["image"]).astype(np.int16), rendered_pixels(b["image"]).astype(np.int16)
    background_a, background_b = np.median(first[visible]), np.median(second[visible])
    if abs(background_a - background_b) > 12:
        return None
    ink = (np.abs(first - background_a) > 28) & visible
    changed = (np.abs(first - second) > 20) & visible
    return int(ink.sum()), int((changed & ink).sum()), int((changed & ~ink).sum())


def is_reveal(a, b, strict=True):
    """True when the later state b is the earlier state a with more content added."""
    if b.get("cut", True) or b["start"] - a["end"] > REVEAL_GAP:
        return False
    metrics = reveal_metrics(a, b)
    if metrics is None:
        return False
    ink, removed, added = metrics
    if ink < 30 or added < 12 or added > 0.35 * HEIGHT * WIDTH:
        return False
    # Replaced content (a moved highlight, a swapped panel) removes about as
    # much as it adds. A build adds far more than camera noise removes.
    # Strict decisions need no OCR: only a little can differ, and additions
    # dominate. The looser check is for the text safety net after OCR.
    allowed, ratio = (8 + 0.04 * ink, 4) if strict else (8 + 0.15 * ink, REVEAL_RATIO)
    return removed <= allowed and added >= ratio * removed


def fold_reveals(candidates):
    """Drop states that are partial builds of the next state; the final state inherits their time."""
    kept = []
    for item in candidates:
        if kept and is_reveal(kept[-1], item):
            item["start"] = min(item["start"], kept.pop()["start"])
        kept.append(item)
    return kept


def visual_groups(candidates):
    groups = []
    exact = {}
    means = np.empty((len(candidates), 108), dtype=np.float32)
    masks = np.empty((len(candidates), 108), dtype=bool)
    for item in candidates:
        key = hashlib.sha256(item["image"]).digest()
        group = exact.get(key)
        if group is None:
            average = item["image"].mean(axis=1)
            count = len(groups)
            tile_mask = masks[:count] & item["mask"]
            nearby = ~((np.abs(means[:count] - average) > 4) & tile_mask).any(axis=1)
            for index in np.flatnonzero(nearby)[::-1]:
                candidate = groups[index]
                prior = candidate[0]
                global_change, tile_change = visual_distance(item, prior)
                if global_change > 0.0015 or tile_change > 0.05:
                    continue
                delta = np.subtract(item["image"], prior["image"], dtype=np.int16)
                delta[~tile_mask[index]] = 0
                if not np.any(np.abs(delta) > 24) or cursor_motion(delta):
                    group = candidate
                    break
        if group is None:
            means[len(groups)] = average
            masks[len(groups)] = item["mask"]
            group = []
            groups.append(group)
        group.append(item)
        exact[key] = group
    return groups


def grab(video, output, candidates, length):
    if not candidates:
        return
    if len(candidates) <= (64 if length > 120 else 3):
        # Sparse candidates on long inputs spend less time seeking than
        # replaying the entire video. Keep seeks bounded and parallel.
        def capture(item):
            path = output / f'candidate-{item["index"]:05d}.jpg'
            decode(video, ["-frames:v", "1", "-q:v", "3", "-threads", "1", str(path)],
                   60, seek=item["index"] / FPS)
            if not path.is_file():
                raise ValueError("Missing selected video frame")
            item["path"] = path
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(capture, candidates))
        return
    indexes = sorted(item["index"] for item in candidates)
    # Average source clips produce a small select list. Use a filter file so a
    # 2-hour dense screen recording does not hit the OS argument-size limit.
    filter_file = output / "grab.filter"
    filter_file.write_text(f"fps={FPS},select='" + "+".join(f"eq(n,{n})" for n in indexes) + "'")
    decode(video, ["-/filter:v", str(filter_file), "-fps_mode", "vfr", "-frames:v", str(len(indexes)), "-q:v", "3",
                   "-threads", "2", str(output / "candidate-%05d.jpg")], 900)
    filter_file.unlink()
    by_index = {item["index"]: item for item in candidates}
    for sequence, index in enumerate(indexes, 1):
        path = output / f"candidate-{sequence:05d}.jpg"
        if not path.is_file():
            raise ValueError("Missing selected video frame")
        by_index[index]["path"] = path


def vision_helper(cache):
    source = Path(__file__).with_name("slide-ocr.swift")
    if VISION_CACHE:
        cache = Path(VISION_CACHE)
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = cache.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise OSError("Vision helper cache is not private")
    digest = hashlib.sha256(source.read_bytes() + platform.platform().encode()).hexdigest()
    helper = cache / f"slide-ocr-{digest}"
    try:
        info = helper.lstat()
    except FileNotFoundError:
        # Parallel runs can compile the same source, but never execute a partial file.
        with tempfile.TemporaryDirectory(dir=cache) as directory:
            binary = Path(directory) / "slide-ocr"
            run(["/usr/bin/swiftc", "-O", str(source), "-o", str(binary)], timeout=45)
            binary.chmod(0o700)
            binary.replace(helper)
    else:
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077 or not info.st_mode & stat.S_IXUSR:
            raise OSError("Vision helper is not a private executable")
    return helper


def vision(candidates, output):
    if sys.platform != "darwin" or not candidates:
        return {}
    try:
        helper = vision_helper(output)
        paths = "\n".join(str(item["path"]) for item in candidates) + "\n"
        data = run([str(helper)], timeout=max(60, len(candidates) * 3), input=paths.encode()).stdout
        return dict(json.loads(line) for line in data.splitlines())
    except (OSError, ValueError, subprocess.SubprocessError):
        return {}


def text_pixels(lines):
    ink = np.zeros((HEIGHT, WIDTH), dtype=bool)
    for line in lines:
        x, y = line["x"], 1 - line["y"]
        half_width, half_height = line["width"] / 2, line["height"] / 2
        left = max(0, math.floor(WIDTH * (x - half_width)) - 1)
        right = min(WIDTH, math.ceil(WIDTH * (x + half_width)) + 1)
        top = max(0, math.floor(HEIGHT * (y - half_height)) - 1)
        bottom = min(HEIGHT, math.ceil(HEIGHT * (y + half_height)) + 1)
        ink[top:bottom, left:right] = True
    return tiles(ink).reshape(108, 192)


def read_text(candidates, output):
    recognized = vision(candidates, output)

    def read_one(item):
        path = item["path"]
        if path.name in recognized:
            lines = recognized[path.name]
            # Vision coordinates have a bottom-left origin. Ignore the centre
            # of OCR lines within a consistently moving camera inset.
            mask = item["mask"].reshape(9, 12)
            visible = [line for line in lines if mask[
                min(8, max(0, int((1 - line["y"]) * 9))), min(11, max(0, int(line["x"] * 12)))]]
            text = "\n".join(line["text"] for line in visible)
            item["ink"] = text_pixels(visible)
        else:
            text = run([TESSERACT, str(path), "stdout", "-l", "eng", "--psm", "11"],
                       timeout=30, env={**os.environ, "OMP_THREAD_LIMIT": "1"}).stdout.decode("utf-8", "replace")
        item["lines"] = normalized_lines(text)
        item["ocr"] = " ".join(text.split())[:1200]

    workers = min(4, max(1, (os.cpu_count() or 2) // 2))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for index, _ in enumerate(pool.map(read_one, candidates), 1):
            progress("slides_read", 100 * index / len(candidates), f"Reading slide text ({index} of {len(candidates)})")


def normalized_lines(text):
    return tuple(line for raw in text.splitlines()
                 if (line := " ".join(unicodedata.normalize("NFKC", raw).casefold().split())))


def numeric_values(text):
    return re.findall(r"[-+−]?[£€$]?\d+(?:[.,:/]\d+)*%?", text)


def same_text(a, b):
    a, b = " ".join(a), " ".join(b)
    if not a or not b or numeric_values(a) != numeric_values(b):
        return False
    if a == b:
        return True
    # Near text is corroboration for visually close images. A changed complete
    # word is evidence of a separate slide, even if the rest is identical.
    if min(len(a), len(b)) < 30:
        return False
    comparison = SequenceMatcher(None, a, b, autojunk=False)
    return comparison.ratio() >= 0.94 and all(
        tag == "equal" or max(j - i, l - k) <= 1
        for tag, i, j, k, l in comparison.get_opcodes())


def line_match(line, lines):
    """Best later line for an earlier line: a prefix of it (a title that grew) or the closest text."""
    best, best_ratio = None, 0.0
    for other in lines:
        if other.startswith(line) and len(line) >= 3 and (len(other) == len(line) or other[len(line)] == " "):
            return other, 1.0
        ratio = SequenceMatcher(None, line, other, autojunk=False).ratio()
        if ratio > best_ratio:
            best, best_ratio = other, ratio
    return best, best_ratio


def text_reveal(lines_a, lines_b):
    """The earlier OCR text is a near-subset of the later text, which has more.

    A line with a changed number is a different slide. A few unmatched
    characters are tolerated because small decorative text is read unreliably.
    """
    text_a, text_b = " ".join(lines_a), " ".join(lines_b)
    if not lines_a or len(text_b) < len(text_a) + 3:
        return False
    missing = 0
    for line in lines_a:
        other, ratio = line_match(line, lines_b)
        numbers = numeric_values(line)
        if ratio >= 0.9 or (ratio >= 0.7 and len(line) >= 5 and numbers):
            if numbers and other[:len(line)] != line and numbers != numeric_values(other):
                return False
        else:
            missing += len(line)
    return missing <= 0.15 * len(text_a)


def informative(item):
    if len(re.findall(r"\w{2,}", item["ocr"])) >= 3:
        return True
    image = rendered_pixels(item["image"])
    return item["motion"] < 0.07 and (changes(image[:, 1:], image[:, :-1]) > 25).mean() >= 0.075


def same_render(a, b, global_change, tile_change):
    if global_change > 0.004 or tile_change > 0.10:
        return False
    ink_a, ink_b = a.get("ink"), b.get("ink")
    if ink_a is None or ink_b is None:
        return global_change <= 0.001 and tile_change <= 0.035 and same_text(a["lines"], b["lines"])
    mask = a["mask"] & b["mask"]
    delta = changes(a["image"][mask], b["image"][mask])
    ink_change = delta[(ink_a | ink_b)[mask]]
    # Cursor and compression changes away from text cannot corroborate an OCR
    # disagreement. In a text region even a small changed glyph can be evidence.
    if not np.any(ink_change > 22):
        return True
    if (ink_change > 22).sum() > 2:
        return False
    return same_text(a["lines"], b["lines"])


def cluster(groups):
    kept = []
    for group in groups:
        item = group[0]
        if not informative(item):
            continue
        for prior in reversed(kept):
            global_change, tile_change = visual_distance(item, prior[0])
            if same_render(item, prior[0], global_change, tile_change):
                prior.extend(group)
                break
        else:
            kept.append(group.copy())
    # Safety net after OCR: a state whose text is contained in the adjacent
    # later state, over a layout that only gained content, is a partial build.
    timeline = sorted((item["start"], index, item) for index, group in enumerate(kept) for item in group)
    parents = {}
    for (_, earlier, a), (_, later, b) in zip(timeline, timeline[1:]):
        if (earlier != later and earlier not in parents and len(kept[earlier]) == 1
                and text_reveal(kept[earlier][0]["lines"], kept[later][0]["lines"]) and is_reveal(a, b, strict=False)):
            parents[earlier] = later
            b["start"] = min(b["start"], a["start"])
    for earlier, later in parents.items():
        while later in parents:
            later = parents[later]
        kept[later].extend(kept[earlier])
    return [group for index, group in enumerate(kept) if index not in parents]


def occurrences(group):
    ranges = []
    for start, end in sorted((item["start"], item["end"]) for item in group):
        if ranges and start <= ranges[-1]["end"]:
            ranges[-1]["end"] = max(ranges[-1]["end"], end)
        else:
            ranges.append({"start": start, "end": end})
    return ranges


def extract(video, output):
    output.mkdir(parents=True, exist_ok=True)
    value = run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)]).stdout
    length = float(value)
    if not math.isfinite(length) or not 0 < length <= 7200:
        raise ValueError("Video duration is outside the 2-hour limit")

    timing = {}
    progress("slides_scan", 0, "Looking for slide changes")
    started = time.monotonic()
    samples = scan(video, output, length)
    candidates = fold_reveals(state_candidates(samples, length))
    del samples
    timing["scan"] = time.monotonic() - started
    started = time.monotonic()
    groups = visual_groups(candidates)
    # Only the representative from each visual group needs native pixels/OCR.
    representatives = [group[0] for group in groups]
    timing["visual"] = time.monotonic() - started
    progress("slides_scan", 90, f"Capturing {len(representatives)} candidate slides")
    started = time.monotonic()
    grab(video, output, representatives, length)
    timing["grab"] = time.monotonic() - started
    started = time.monotonic()
    read_text(representatives, output)
    timing["ocr"] = time.monotonic() - started
    started = time.monotonic()
    kept = cluster(groups)
    if len(kept) > SLIDE_LIMIT:
        # Favor content with readable text and meaningful time on screen across
        # the entire recording, then restore chronological display order.
        kept.sort(key=lambda group: (bool(group[0]["lines"]),
                                     sum(r["end"] - r["start"] for r in occurrences(group))), reverse=True)
        kept = kept[:SLIDE_LIMIT]

    result = []
    for index, group in enumerate(sorted(kept, key=lambda group: min(item["start"] for item in group))):
        item = group[0]
        target = output / f"frame-{index:05d}.jpg"
        source = item["path"]
        if source.stat().st_size > 1_572_864:
            run([FFMPEG, "-loglevel", "error", "-nostdin", "-i", str(source), "-vf", "scale='min(1280,iw)':-2",
                 "-frames:v", "1", "-q:v", "4", str(target)], timeout=30)
        else:
            os.replace(source, target)
        ranges = occurrences(group)
        current = next(r for r in ranges if r["start"] <= item["start"] < r["end"])
        result.append({"time": item["index"] / FPS, "sceneStart": current["start"], "sceneEnd": current["end"],
                       "occurrences": ranges, "ocr": item["ocr"], "file": target.name, "selection": "settled-visual-change"})
    for path in output.glob("candidate-*.jpg"):
        path.unlink()
    timing["cluster"] = time.monotonic() - started
    return {"duration": length, "frames": result, "timing": timing,
            "counts": {"candidates": len(candidates), "ocrCandidates": len(representatives), "unique": len(result)}}


if __name__ == "__main__":
    if sys.argv[1:] == ["--prepare-vision"] and VISION_CACHE and sys.platform == "darwin":
        vision_helper(Path(VISION_CACHE))
        sys.exit(0)
    if len(sys.argv) != 4:
        raise SystemExit("usage: extract-frames.py VIDEO OUTPUT_DIR RESULT_JSON")
    Path(sys.argv[3]).write_text(json.dumps(extract(Path(sys.argv[1]), Path(sys.argv[2])), ensure_ascii=False))
