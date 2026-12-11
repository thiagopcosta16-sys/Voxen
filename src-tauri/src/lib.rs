#[tauri::command]
fn get_game_activity() -> Option<&'static str> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let script = r#"$bedrock=Get-Process -Name 'Minecraft.Windows' -ErrorAction SilentlyContinue; if($bedrock){'minecraft'; exit}; $java=Get-CimInstance Win32_Process -Filter "Name='javaw.exe' OR Name='java.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'net\.minecraft\.client\.main\.Main|net\.fabricmc\.loader\.impl\.launch\.knot\.KnotClient|cpw\.mods\.bootstraplauncher\.BootstrapLauncher|net\.minecraft\.launchwrapper\.Launch' }; if($java){'minecraft'}"#;
        let output = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .ok()?;
        if output.status.success() && String::from_utf8_lossy(&output.stdout).trim() == "minecraft" {
            return Some("minecraft");
        }
    }
    None
}

#[tauri::command]
fn open_metered_setup() -> Result<(), String> {
    const URL: &str = "https://www.metered.ca/tools/openrelay/";

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        return std::process::Command::new("cmd.exe")
            .args(["/C", "start", "", URL])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Não foi possível abrir o site: {error}"));
    }

    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let opener = "xdg-open";

    #[cfg(unix)]
    {
        return std::process::Command::new(opener)
            .arg(URL)
            .spawn()
            .map(|_| ())
            .map_err(|error| format!("Não foi possível abrir o site: {error}"));
    }

    #[cfg(not(any(windows, unix)))]
    Err("A abertura do navegador não é compatível com este sistema.".into())
}

#[tauri::command]
fn window_action(window: tauri::Window, action: String) -> Result<bool, String> {
    match action.as_str() {
        "minimize" => {
            window.minimize().map_err(|error| error.to_string())?;
            Ok(false)
        }
        "toggle-maximize" => {
            let maximized = window.is_maximized().map_err(|error| error.to_string())?;
            if maximized {
                window.unmaximize().map_err(|error| error.to_string())?;
            } else {
                window.maximize().map_err(|error| error.to_string())?;
            }
            Ok(!maximized)
        }
        "is-maximized" => window.is_maximized().map_err(|error| error.to_string()),
        "close" => {
            window.close().map_err(|error| error.to_string())?;
            Ok(false)
        }
        _ => Err("Ação de janela inválida.".into()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![get_game_activity, open_metered_setup, window_action]);

    #[cfg(all(windows, not(debug_assertions)))]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(all(windows, not(debug_assertions)))]
    let builder = builder.setup(|app| {
        // O protótipo local não consulta atualizações durante o desenvolvimento.
        // Em uma versão publicada, verifica silenciosamente e instala apenas pacotes assinados.
        if !cfg!(debug_assertions) {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                use tauri_plugin_updater::UpdaterExt;

                let Ok(updater) = handle.updater() else {
                    return;
                };
                let Ok(Some(update)) = updater.check().await else {
                    return;
                };
                if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
                    handle.restart();
                }
            });
        }
        Ok(())
    });

    builder
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o VOXEN");
}
