/// Whether this computer asks for less transparency. A Mac's WebKit doesn't know the media query
/// `prefers-reduced-transparency`, so the page asks here; elsewhere it already knows.
#[tauri::command]
pub fn reduced_transparency() -> bool {
    #[cfg(target_os = "macos")]
    // Safe: both are plain reads of AppKit, and this command runs on the main thread.
    unsafe {
        use objc2::runtime::AnyObject;
        use objc2::{class, msg_send};

        let workspace: *mut AnyObject = msg_send![class!(NSWorkspace), sharedWorkspace];
        !workspace.is_null() && msg_send![workspace, accessibilityDisplayShouldReduceTransparency]
    }
    #[cfg(not(target_os = "macos"))]
    false
}
