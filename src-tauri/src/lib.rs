#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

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
