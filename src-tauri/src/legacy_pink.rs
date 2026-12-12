//! Upgrade-only recovery of the old Tauri assets. No pictures in the new EXE.
//! The installer saves the previous executable as inert data before replacing it.
//! Never run the old app, read a profile, or decompress unrecognised input.
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::os::windows::fs::MetadataExt;
use std::path::Path;

const MAX_BINARY: u64 = 96 * 1024 * 1024;
const MAX_IMAGE: u64 = 2 * 1024 * 1024;
const REPARSE_POINT: u32 = 0x400;
const PINK: &str = "genai-pink";
const NAMES: [&str; 5] = ["idle", "blink", "proud", "sad", "shy"];

// First eight bytes, length and SHA-256 of the *compressed* Tauri asset, independent
// of section offsets or linker ordering. See scripts/verify-legacy-pink.cjs, which
// compares decoded PNGs and optimized WebPs to the repository archive byte-for-byte.
struct Asset(u64, usize, &'static str);
const PNG: [Asset; 5] = [
    Asset(
        0x9b0df51635aa97c2,
        1328411,
        "5d7a75b79022ed78586caf9d3844a7802649da2c04e39442ccabef564d01a5dd",
    ),
    Asset(
        0x9bac33170794dd0e,
        1344645,
        "e2022eef43c73e3aa04d86bd22420af7842104b3c0037a3b0f67418d4257eebc",
    ),
    Asset(
        0xcbffff0955237e64,
        1367412,
        "044295e84d541a5ab568ff73208d7048ab5747e09bb995019d9848c65959f749",
    ),
    Asset(
        0xcbffff095523fecc,
        1507052,
        "1164085ef458a855cf92739c0f78348882570ed020438f66f0f8102df7e05ac0",
    ),
    Asset(
        0xcbffff0b5522ee8c,
        1456994,
        "4eaedfbaea00856e294a7771c3a6481d3facd964865b0685202284cef0afa854",
    ),
];
const WEBP: [Asset; 5] = [
    Asset(
        0xab65a40852494646,
        84177,
        "9a87078cecf4cb6930f85d7d0285aebee0f7e49e06482932d95eafae2a00dc1b",
    ),
    Asset(
        0xabc6970852494646,
        77715,
        "c70df8fccfa5d9483064f6b17fe4d5608f84be3870c123debd38e4286ea65707",
    ),
    Asset(
        0xabd5a00852494646,
        82353,
        "e7dee1fcf2eaf950b8deb82f33ca8d0238a4f9e2eca87bd5b6cd9d93871d9f2b",
    ),
    Asset(
        0xab4db90852494646,
        94881,
        "89baa6fd7985a8c61eca2dfc6fc68d0304ce530669d480c22a67e5d7c7f3b5e7",
    ),
    Asset(
        0xab9fa40852494646,
        84293,
        "cdb6d294fb63d27da5f6942b8c98173a8d28f66d3a69ceebe12a53efab582f89",
    ),
];

fn extract(binary: &[u8], spec: &Asset) -> Option<Vec<u8>> {
    let prefix = spec.0.to_be_bytes();
    let offset = binary.windows(prefix.len()).position(|w| w == prefix)?;
    let bytes = binary.get(offset..offset + spec.1)?;
    if format!("{:x}", Sha256::digest(bytes)) != spec.2 {
        return None;
    }
    let mut image = Vec::new();
    brotli_decompressor::Decompressor::new(bytes, 4096)
        .take(MAX_IMAGE + 1)
        .read_to_end(&mut image)
        .ok()?;
    (!image.is_empty() && image.len() <= MAX_IMAGE as usize).then_some(image)
}

fn local_exists(base: &Path) -> io::Result<bool> {
    for id in [PINK, "lin-cat"] {
        match fs::symlink_metadata(base.join(id)) {
            Ok(_) => return Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(e),
        }
    }
    Ok(false)
}

fn validate_dir(path: &Path) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() && m.file_attributes() & REPARSE_POINT == 0 => Ok(()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
        _ => Err(io::Error::other("unexpected character directory")),
    }
}

fn save(base: &Path, ext: &str, images: &[Vec<u8>]) -> io::Result<()> {
    if local_exists(base)? {
        return Ok(());
    }
    fs::create_dir_all(base)?;
    let staging = base.join(format!(".pink-upgrade-{}", std::process::id()));
    fs::create_dir(&staging)?;
    let result = (|| {
        let frames = staging.join("frames");
        fs::create_dir(&frames)?;
        for (name, image) in NAMES.iter().zip(images) {
            fs::write(frames.join(format!("{name}.{ext}")), image)?;
        }
        // Both source expressions used the exact same image in the old pack.
        fs::write(frames.join(format!("angry.{ext}")), &images[2])?;
        let manifest = serde_json::json!({
            "schemaVersion": 1, "id": PINK, "name": "霓音", "kind": "character-pack",
            "description": "粉色猫娘 · 全息航行服",
            "frames": {"idle": {"src": format!("frames/idle.{ext}")}},
            "expressions": ["proud","shy","angry"]
        });
        fs::write(
            staging.join("manifest.json"),
            serde_json::to_vec_pretty(&manifest)?,
        )?;
        if local_exists(base)? {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "local pack appeared",
            ));
        }
        fs::rename(&staging, base.join(PINK))
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(staging);
    }
    result
}

pub fn preserve(data: &Path, previous: &Path) -> io::Result<bool> {
    let base = data.join("character-packs");
    validate_dir(data)?;
    validate_dir(&base)?;
    if local_exists(&base)? {
        return Ok(true);
    }
    let info = fs::symlink_metadata(previous)?;
    if !info.is_file() || info.file_attributes() & REPARSE_POINT != 0 || info.len() > MAX_BINARY {
        return Ok(false);
    }
    let mut binary = Vec::new();
    fs::File::open(previous)?
        .take(MAX_BINARY + 1)
        .read_to_end(&mut binary)?;
    if binary.len() > MAX_BINARY as usize || !binary.starts_with(b"MZ") {
        return Ok(false);
    }
    for (ext, specs) in [("png", &PNG), ("webp", &WEBP)] {
        if let Some(images) = specs
            .iter()
            .map(|spec| extract(&binary, spec))
            .collect::<Option<Vec<_>>>()
        {
            save(&base, ext, &images)?;
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_install_and_incomplete_upgrade_never_seed_pink() {
        let data =
            std::env::temp_dir().join(format!("catstella-archive-empty-{}", std::process::id()));
        fs::create_dir_all(&data).unwrap();
        let previous = data.join("previous.dat");
        let mut fake = b"MZ".to_vec();
        fake.extend(WEBP[0].0.to_be_bytes());
        fake.resize(WEBP[0].1 + 2, 0);
        fs::write(&previous, fake).unwrap();
        assert!(!preserve(&data, &previous).unwrap());
        assert!(!data.join("character-packs").exists());
        fs::remove_dir_all(data).unwrap();
    }

    #[test]
    fn preexisting_either_name_wins_even_if_incomplete() {
        let data =
            std::env::temp_dir().join(format!("catstella-archive-local-{}", std::process::id()));
        let base = data.join("character-packs");
        for id in [PINK, "lin-cat"] {
            let local = base.join(id);
            fs::create_dir_all(&local).unwrap();
            fs::write(local.join("manifest.json"), "custom").unwrap();
            assert!(preserve(&data, &data.join("absent.dat")).unwrap());
            assert_eq!(
                fs::read_to_string(local.join("manifest.json")).unwrap(),
                "custom"
            );
            assert_eq!(fs::read_dir(&base).unwrap().count(), 1);
            fs::remove_dir_all(local).unwrap();
        }
        fs::remove_dir_all(data).unwrap();
    }
}
