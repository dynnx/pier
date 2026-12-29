//! Puts a window back where it was, also on a screen with another scale.
//!
//! Windows announces the scale of the new screen while a window moves there, and the window
//! library then multiplies its size. So the move comes first, and the size is looked at once
//! more. Kept apart from `window_placement`, so that it can be tested on every system.
#![cfg_attr(not(windows), allow(dead_code))]

/// What is asked of a window. Sizes are physical pixels.
pub trait Settle {
    fn place(&self, x: i32, y: i32);
    fn resize(&self, width: u32, height: u32);
    fn inner(&self) -> Option<(u32, u32)>;
    fn outer(&self) -> Option<(u32, u32)>;
}

/// `fit` gives the place for the outer size the window really got. Returns that place.
pub fn settle<W: Settle>(
    window: &W,
    at: (i32, i32),
    size: (u32, u32),
    fit: impl Fn((u32, u32)) -> (i32, i32),
) -> (i32, i32) {
    window.place(at.0, at.1);
    window.resize(size.0, size.1);
    let place = fit(window.outer().unwrap_or(size));
    if place != at {
        window.place(place.0, place.1);
    }
    // That move, or a late word about the scale, may have changed it again.
    if window.inner().is_some_and(|now| now != size) {
        window.resize(size.0, size.1);
    }
    place
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    /// Two screens beside each other, the second one from 1920 on, each with its own scale.
    struct Screens {
        scales: (f64, f64),
        at: Cell<(i32, i32)>,
        size: Cell<(u32, u32)>,
    }

    impl Screens {
        fn new(scales: (f64, f64)) -> Self {
            Self {
                scales,
                at: Cell::new((100, 100)),
                size: Cell::new((1280, 800)),
            }
        }
        /// The screen that holds most of the window.
        fn scale(&self) -> f64 {
            let middle = self.at.get().0 + self.size.get().0 as i32 / 2;
            if middle >= 1920 {
                self.scales.1
            } else {
                self.scales.0
            }
        }
        fn change(&self, work: impl FnOnce()) {
            let before = self.scale();
            work();
            let by = self.scale() / before;
            let (w, h) = self.size.get();
            self.size.set((
                (w as f64 * by).round() as u32,
                (h as f64 * by).round() as u32,
            ));
        }
    }

    impl Settle for Screens {
        fn place(&self, x: i32, y: i32) {
            self.change(|| self.at.set((x, y)));
        }
        fn resize(&self, width: u32, height: u32) {
            self.change(|| self.size.set((width, height)));
        }
        fn inner(&self) -> Option<(u32, u32)> {
            Some(self.size.get())
        }
        fn outer(&self) -> Option<(u32, u32)> {
            let (w, h) = self.size.get();
            Some((w + 16, h + 9))
        }
    }

    #[test]
    fn the_size_stays_at_every_start_on_a_screen_with_another_scale() {
        for scales in [(1.0, 1.5), (1.5, 1.0), (1.0, 1.0), (2.0, 1.25)] {
            let mut size = (1200, 700);
            for _ in 0..5 {
                // Made on the first screen, and last seen on the second.
                let window = Screens::new(scales);
                let place = settle(&window, (2100, 80), size, |_| (2100, 80));
                assert_eq!((place, window.at.get()), ((2100, 80), (2100, 80)));
                size = window.size.get();
            }
            assert_eq!(size, (1200, 700), "{scales:?}");
        }
    }

    #[test]
    fn a_window_that_has_to_move_again_keeps_its_size() {
        // Its real frame is wider than thought, and the second move goes over the edge.
        let window = Screens::new((1.0, 1.5));
        let place = settle(&window, (1500, 80), (1000, 700), |(w, _)| {
            (2400 - w as i32, 80)
        });
        assert_eq!(window.at.get(), place);
        assert_eq!(window.size.get(), (1000, 700));
    }
}
