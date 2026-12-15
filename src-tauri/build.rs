use std::{env, fs, io, path::PathBuf};

fn main() {
    let dict = "../Antigravity-Dream-Skin/assets/localization/zh-CN.json";
    let bytes = match fs::read(dict) {
        Ok(bytes) => {
            println!("cargo:rerun-if-changed={dict}");
            bytes
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            println!("cargo:rerun-if-changed=../Antigravity-Dream-Skin/assets");
            b"{}".to_vec()
        }
        Err(err) => panic!("Unable to read optional localization dictionary: {err}"),
    };
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo OUT_DIR"));
    fs::write(out.join("host-zh-CN.json"), bytes).expect("stage optional localization dictionary");
    // Older installs predate pack metadata. Embed only the official lookup
    // keys and presentation metadata, not the catalog's artwork or URLs.
    let catalog = "../online-assets/catalog.json";
    println!("cargo:rerun-if-changed={catalog}");
    let mut index = serde_json::Map::new();
    if let Ok(bytes) = fs::read(catalog) {
        let doc: serde_json::Value = serde_json::from_slice(&bytes).expect("local catalog");
        for item in doc["items"].as_array().into_iter().flatten() {
            if item["kind"] == "wallpaper" && item["pack"].is_object() {
                if let Some(id) = item["id"].as_str() {
                    let pack = &item["pack"];
                    index.insert(format!("online-{id}"), serde_json::json!({
                        "digest":item["sha256"], "id":pack["id"],
                        "name":pack["name"], "position":pack["position"]
                    }));
                }
            }
        }
    }
    fs::write(out.join("wall-series.json"), serde_json::to_vec(&index).unwrap()).unwrap();
    tauri_build::build();
}
