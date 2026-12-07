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
    tauri_build::build();
}
