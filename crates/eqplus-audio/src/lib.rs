/// Platform audio backend entrypoint (Windows WASAPI/APO, Linux PipeWire).
pub fn backend_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows-wasapi"
    }
    #[cfg(target_os = "linux")]
    {
        "linux-pipewire"
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        "unsupported"
    }
}
