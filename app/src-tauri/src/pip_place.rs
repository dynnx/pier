//! Where the small picture-in-picture window goes and how large it is. Only sums, so they can be tested
//! without a window. Positions are in the desktop's own units (points on a Mac, pixels elsewhere),
//! sizes in points; `scale` is how many units one point is on that screen.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Screen {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub scale: f64,
}

/// The small window: kept when it closes, handed back the next time it opens.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Place {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// The picture's width through its height. Until it is known, that of nearly everything.
pub fn shape(asked: Option<f64>) -> f64 {
    match asked {
        Some(s) if s.is_finite() && s > 0.0 => s.clamp(0.75, 2.8),
        _ => 16.0 / 9.0,
    }
}

/// The smallest window with this shape that its buttons still fit in.
pub fn least(shape: f64) -> (f64, f64) {
    let width = (180.0 * shape).max(360.0);
    (width.round(), (width / shape).round())
}

fn usable(place: Place) -> bool {
    [place.x, place.y, place.width, place.height].iter().all(|v| v.is_finite())
        && place.width > 0.0
        && place.height > 0.0
}

/// As large as last time and in the same corner; bottom right on the current screen the first time,
/// or when that screen is gone.
pub fn fit(screens: &[Screen], current: Screen, shape: f64, last: Option<Place>) -> Place {
    let last = last.filter(|p| usable(*p));
    let middle = |s: &Screen, p: &Place| {
        (p.x + p.width * s.scale / 2.0, p.y + p.height * s.scale / 2.0)
    };
    let home = last.and_then(|p| {
        screens.iter().copied().find(|s| {
            let (x, y) = middle(s, &p);
            x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height
        })
    });
    let screen = home.unwrap_or(current);
    let (room_w, room_h) = (screen.width / screen.scale, screen.height / screen.scale);
    let area = last.map_or(480.0 * 270.0, |p| p.width * p.height);
    let width = (area * shape)
        .sqrt()
        .max(least(shape).0)
        .min(room_w * 0.9)
        .min(room_h * 0.9 * shape);
    let (width, height) = (width.round(), (width / shape).round());
    let (w, h) = (width * screen.scale, height * screen.scale);
    let (mut x, mut y) = (
        screen.x + screen.width - w - 24.0 * screen.scale,
        screen.y + screen.height - h - 56.0 * screen.scale,
    );
    if let (Some(p), true) = (last, home.is_some()) {
        // Another shape grows away from the corner it stands in.
        let (mx, my) = middle(&screen, &p);
        x = if mx > screen.x + screen.width / 2.0 { p.x + p.width * screen.scale - w } else { p.x };
        y = if my > screen.y + screen.height / 2.0 { p.y + p.height * screen.scale - h } else { p.y };
    }
    Place {
        x: x.clamp(screen.x, (screen.x + screen.width - w).max(screen.x)),
        y: y.clamp(screen.y, (screen.y + screen.height - h).max(screen.y)),
        width,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MAC: Screen = Screen { x: 0.0, y: 0.0, width: 1512.0, height: 982.0, scale: 1.0 };
    const RIGHT: Screen = Screen { x: 1512.0, y: -200.0, width: 1920.0, height: 1080.0, scale: 1.0 };
    const PC: Screen = Screen { x: 0.0, y: 0.0, width: 3840.0, height: 2160.0, scale: 1.5 };
    const WIDE: f64 = 16.0 / 9.0;

    fn no_border(p: Place, shape: f64) {
        assert!((p.width / shape - p.height).abs() <= 1.0, "{p:?} is not {shape}");
    }

    #[test]
    fn first_time_it_is_the_pictures_shape_bottom_right() {
        let p = fit(&[MAC], MAC, shape(None), None);
        assert_eq!(p, Place { x: 1008.0, y: 656.0, width: 480.0, height: 270.0 });
        for s in [4.0 / 3.0, 1.85, 2.39] {
            no_border(fit(&[MAC], MAC, shape(Some(s)), None), s);
        }
    }

    #[test]
    fn on_windows_places_are_pixels_and_sizes_are_not() {
        let p = fit(&[PC], PC, WIDE, None);
        assert_eq!(p, Place { x: 3840.0 - 720.0 - 36.0, y: 2160.0 - 405.0 - 84.0, width: 480.0, height: 270.0 });
        assert_eq!(fit(&[PC], PC, WIDE, Some(p)), p);
    }

    #[test]
    fn it_comes_back_where_and_how_large_it_was() {
        let last = Place { x: 40.0, y: 60.0, width: 640.0, height: 360.0 };
        assert_eq!(fit(&[MAC], MAC, WIDE, Some(last)), last);
        let other = Place { x: 1600.0, y: -100.0, width: 640.0, height: 360.0 };
        assert_eq!(fit(&[MAC, RIGHT], MAC, WIDE, Some(other)), other);
    }

    #[test]
    fn a_screen_that_is_gone_gives_the_corner_of_this_one() {
        let other = Place { x: 1600.0, y: -100.0, width: 640.0, height: 360.0 };
        let p = fit(&[MAC], MAC, WIDE, Some(other));
        assert_eq!((p.x, p.y, p.width), (848.0, 566.0, 640.0));
    }

    #[test]
    fn another_shape_keeps_its_corner_and_its_size_on_the_whole() {
        let last = Place { x: 1008.0, y: 656.0, width: 480.0, height: 270.0 };
        let p = fit(&[MAC], MAC, 4.0 / 3.0, Some(last));
        no_border(p, 4.0 / 3.0);
        assert_eq!((p.x + p.width, p.y + p.height), (1488.0, 926.0));
    }

    #[test]
    fn half_off_the_screen_or_nonsense_still_ends_on_it() {
        let off = Place { x: -200.0, y: 900.0, width: 640.0, height: 160.0 };
        let p = fit(&[MAC], MAC, WIDE, Some(off));
        assert!(p.x >= 0.0 && p.y + p.height <= 982.0);
        let bad = Place { x: f64::NAN, y: 0.0, width: 0.0, height: -4.0 };
        assert_eq!(fit(&[MAC], MAC, WIDE, Some(bad)), fit(&[MAC], MAC, WIDE, None));
        let huge = Place { x: 0.0, y: 0.0, width: 9000.0, height: 900.0 };
        let p = fit(&[MAC], MAC, WIDE, Some(huge));
        assert!(p.width <= 1512.0 && p.height <= 982.0);
        no_border(p, WIDE);
    }

    #[test]
    fn the_smallest_keeps_the_shape_and_the_buttons() {
        assert_eq!(least(WIDE), (360.0, 203.0));
        assert_eq!(least(4.0 / 3.0), (360.0, 270.0));
        assert_eq!(least(2.4), (432.0, 180.0));
        assert_eq!(shape(Some(f64::NAN)), WIDE);
        assert_eq!(shape(Some(0.2)), 0.75);
    }
}
