import importlib.util
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location("extract_frames", Path(__file__).with_name("extract-frames.py"))
slides = importlib.util.module_from_spec(spec)
spec.loader.exec_module(slides)


def frame(image, start, end, text="", mask=None, cut=True):
    if mask is None:
        mask = np.ones(108, dtype=bool)
    item = slides.make_candidate(np.array([image, image]), 0, 2, mask.reshape(9, 12), 0, end, cut=cut)
    item.update(start=start, end=end, ocr=text, lines=slides.normalized_lines(text),
                ink=np.ones((108, 192), dtype=bool))
    return item


class SlideTests(unittest.TestCase):
    def test_short_dense_video_captures_frames_in_one_decode(self):
        with TemporaryDirectory() as directory:
            output = Path(directory)
            candidates = [{"index": n} for n in (9, 3, 18, 12)]

            def decode(_video, args, _timeout):
                self.assertIn("eq(n,3)+eq(n,9)+eq(n,12)+eq(n,18)", (output / "grab.filter").read_text())
                for sequence in range(1, 5):
                    Path(args[-1] % sequence).touch()

            with patch.object(slides, "decode", side_effect=decode) as called:
                slides.grab(Path("video.mp4"), output, candidates, 19.0)
                self.assertEqual(called.call_count, 1)
            self.assertEqual([x["path"].name for x in candidates],
                             ["candidate-00002.jpg", "candidate-00001.jpg", "candidate-00004.jpg", "candidate-00003.jpg"])

    def test_vision_helper_is_reused_and_symlinks_are_refused(self):
        with TemporaryDirectory() as directory:
            cache = Path(directory) / "cache"

            def compile_helper(args, **_kwargs):
                Path(args[-1]).touch()

            with patch.object(slides, "VISION_CACHE", str(cache)), patch.object(slides, "run", side_effect=compile_helper) as called:
                helper = slides.vision_helper(cache)
                self.assertEqual(slides.vision_helper(cache), helper)
                self.assertEqual(called.call_count, 1)
                helper.unlink()
                helper.symlink_to("/usr/bin/true")
                with self.assertRaises(OSError):
                    slides.vision_helper(cache)

    def test_returning_slide_keeps_both_times_with_moving_inset(self):
        image = np.full((108, 192), 240, dtype=np.uint8)
        second = image.copy()
        second[:, :48] = 50
        middle = image.copy()
        middle[25:60, 55:130] = 90
        mask = np.ones((9, 12), dtype=bool)
        mask[:, :3] = False
        groups = slides.visual_groups([frame(image, 0, 4, mask=mask), frame(middle, 4, 8, mask=mask),
                                       frame(second, 8, 11, mask=mask)])
        self.assertEqual(len(groups), 2)
        self.assertEqual(slides.occurrences(groups[0]), [{"start": 0, "end": 4}, {"start": 8, "end": 11}])

    def test_moving_cursor_skips_ocr_but_small_content_edit_does_not(self):
        a = np.zeros((108, 192), dtype=np.uint8)
        a[25:27, 45] = 240
        b = np.zeros_like(a)
        b[40:42, 75] = 240
        c = b.copy()
        c[50:52, 75] = 240
        x, y, z = [frame(img, idx * 4, idx * 4 + 3) for idx, img in enumerate((a, b, c))]
        self.assertEqual([len(group) for group in slides.visual_groups([x, y, z])], [2, 1])

    def test_changed_digit_and_changed_bullet_survive_missing_ocr_detail(self):
        image = np.full((108, 192), 250, dtype=np.uint8)
        changed = image.copy()
        changed[24:27, 24:26] = 0
        a = frame(image, 0, 5, "Starts at $149 per month\nContact us for details")
        b = frame(changed, 5, 10, "Starts at $148 per month\nContact us for details")
        c = frame(changed, 5, 10, a["ocr"])
        self.assertFalse(slides.same_text(a["lines"], b["lines"]))
        self.assertEqual(len(slides.cluster([[a], [b]])), 2)
        self.assertEqual(len(slides.cluster([[a], [c]])), 2)

    def test_adjacent_reveal_keeps_final_frame_and_full_appearance(self):
        image = np.zeros((108, 192), dtype=np.uint8)
        image[5:8, 10:60] = 240
        complete = image.copy()
        complete[22:25, 30:80] = 240
        a = frame(image, 0, 3, "Key concepts\nFirst item")
        b = frame(complete, 3, 10, "Key concepts\nFirst item\nSecond item", cut=False)
        kept = slides.cluster([[a], [b]])
        self.assertEqual(len(kept), 1)
        self.assertIs(kept[0][0], b)
        self.assertEqual(slides.occurrences(kept[0]), [{"start": 0, "end": 10}])

    def test_visual_reveal_folds_partial_states_before_ocr(self):
        paper = np.full((108, 192), 240, dtype=np.uint8)
        first, second, third = paper.copy(), paper.copy(), paper.copy()
        first[10:14, 10:60] = 30
        second[:] = first
        second[30:34, 10:90] = 30
        third[:] = second
        third[50:54, 10:80] = 30
        states = [frame(first, 0, 4), frame(second, 4, 9, cut=False), frame(third, 9, 20, cut=False)]
        kept = slides.fold_reveals(states)
        self.assertEqual(len(kept), 1)
        self.assertIs(kept[0], states[2])
        self.assertEqual((kept[0]["start"], kept[0]["end"]), (0, 20))

    def test_replaced_content_hard_cut_changed_digit_and_gap_stay_separate(self):
        paper = np.full((108, 192), 240, dtype=np.uint8)
        a = paper.copy()
        a[10:14, 10:60] = 30
        a[40:44, 20:50] = 30
        replaced = paper.copy()
        replaced[10:14, 10:60] = 30
        replaced[70:74, 20:90] = 30
        digit = a.copy()
        digit[40:44, 20:26] = 240
        digit[60:64, 20:90] = 30
        grown = a.copy()
        grown[70:74, 20:90] = 30
        self.assertEqual(len(slides.fold_reveals([frame(a, 0, 4), frame(replaced, 4, 8, cut=False)])), 2)
        self.assertEqual(len(slides.fold_reveals([frame(a, 0, 4), frame(digit, 4, 8, cut=False)])), 2)
        self.assertEqual(len(slides.fold_reveals([frame(a, 0, 4), frame(grown, 4, 8, cut=True)])), 2)
        self.assertEqual(len(slides.fold_reveals([frame(a, 0, 4), frame(grown, 9, 12, cut=False)])), 2)
        self.assertEqual(len(slides.fold_reveals([frame(a, 0, 4), frame(grown, 4, 8, cut=False)])), 1)

    def test_animated_presenter_tiles_do_not_block_a_reveal(self):
        paper = np.full((108, 192), 240, dtype=np.uint8)
        a = paper.copy()
        a[10:14, 10:60] = 30
        a[20:60, 150:190] = 200
        b = a.copy()
        b[40:44, 10:90] = 30
        b[20:60, 150:190] = 90
        x, y = frame(a, 0, 4), frame(b, 4, 9, cut=False)
        self.assertEqual(len(slides.fold_reveals([x, y])), 2)
        x["animated"] = y["animated"] = np.zeros((9, 12), dtype=bool).reshape(-1)
        x["animated"][[i for i in range(108) if i % 12 >= 9 and 1 <= i // 12 <= 4]] = True
        self.assertEqual(len(slides.fold_reveals([x, y])), 1)

    def test_text_safety_net_merges_extended_title_but_not_changed_numbers(self):
        image = np.zeros((108, 192), dtype=np.uint8)
        image[10:14, 10:60] = 200
        complete = image.copy()
        complete[10:14, 60:80] = 200
        complete[30:34, 10:50] = 200
        a = frame(image, 0, 3, "The journey\nExplained")
        b = frame(complete, 3, 9, "The journey\nExplained first\nSo the question", cut=False)
        kept = slides.cluster([[a], [b]])
        self.assertEqual(len(kept), 1)
        self.assertEqual(slides.occurrences(kept[0]), [{"start": 0, "end": 9}])
        c = frame(image, 0, 3, "Price is 149 per month\nContact us today")
        d = frame(complete, 3, 9, "Price is 148 per month\nContact us today\nBook a call now", cut=False)
        self.assertEqual(len(slides.cluster([[c], [d]])), 2)


if __name__ == "__main__":
    unittest.main()
