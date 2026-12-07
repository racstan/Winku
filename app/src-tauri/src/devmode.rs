// Developer switches that never matter to a normal run (docs/TESTING.md):
//   WINKU_FAUX_SCRIPT=<file.json>  run the real app on the scripted `winku-faux` model, in its
//                                  own data dir, so a person can type to it and watch.
//   WINKU_DATA_DIR=<dir>           use this data dir instead of <data>/winku.
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

/// Characters per second of the scripted model unless the file says otherwise: slow enough that
/// thinking visibly streams.
const DEFAULT_TOKENS_PER_SECOND: u64 = 30;

/// The data dir under the OS data dir: `winku`, `winku-dev` when a faux script is set, or
/// WINKU_DATA_DIR. One place, so settings, memory, threads and the visuals protocol agree.
pub fn data_dir(os_data_dir: &Path) -> PathBuf {
    resolve_data_dir(
        os_data_dir,
        std::env::var_os("WINKU_DATA_DIR").map(PathBuf::from),
        std::env::var_os("WINKU_FAUX_SCRIPT").is_some(),
    )
}

fn resolve_data_dir(os_data_dir: &Path, over: Option<PathBuf>, faux: bool) -> PathBuf {
    match over.filter(|p| !p.as_os_str().is_empty()) {
        Some(dir) => dir,
        None if faux => os_data_dir.join("winku-dev"),
        None => os_data_dir.join("winku"),
    }
}

/// The faux options (the engine's `faux` field of `configure`) from the file named by
/// WINKU_FAUX_SCRIPT. None when the variable is not set; a bad file is reported and reads as an
/// empty script (the scripted model then just echoes).
pub fn faux_options_from_env() -> Option<Value> {
    let path = std::env::var_os("WINKU_FAUX_SCRIPT")?;
    let result = std::fs::read_to_string(&path)
        .map_err(|e| format!("can't read {}: {e}", Path::new(&path).display()))
        .and_then(|text| parse_script(&text));
    Some(result.unwrap_or_else(|e| {
        eprintln!("winku: WINKU_FAUX_SCRIPT: {e}");
        parse_script("[]").unwrap_or(Value::Null)
    }))
}

/// A script file is an array of steps, or `{ "tokensPerSecond": 30, "replies": [steps] }`.
/// The result is the faux options: reasoning on and a slow stream unless the file says otherwise.
pub fn parse_script(text: &str) -> Result<Value, String> {
    let parsed: Value = serde_json::from_str(text).map_err(|e| format!("not valid JSON: {e}"))?;
    let mut options: Map<String, Value> = match parsed {
        Value::Array(replies) => Map::from_iter([("replies".to_string(), Value::Array(replies))]),
        Value::Object(map) => map,
        _ => return Err("expected an array of steps or an object with `replies`".into()),
    };
    if !matches!(options.get("replies"), Some(Value::Array(_))) {
        return Err("`replies` must be an array of steps".into());
    }
    options
        .entry("tokensPerSecond")
        .or_insert(json!(DEFAULT_TOKENS_PER_SECOND));
    options.entry("reasoning").or_insert(json!(true));
    Ok(Value::Object(options))
}

/// `configure` for the scripted model: the dev settings as they are, with the model swapped.
pub fn faux_configure(base: Option<Value>, data_dir: &Path, faux: &Value) -> Value {
    let mut message = base.unwrap_or_else(|| json!({ "type": "configure" }));
    message["dataDir"] = json!(data_dir);
    message["provider"] = json!({ "kind": "catalog", "id": "winku-faux" });
    message["main"] = json!({ "id": "faux-1", "thinking": "medium" });
    message["memoryTidy"] = json!(false);
    message["faux"] = faux.clone();
    message
}

/// With a faux script, the dev settings name the scripted model, so the bar opens straight to a
/// text box instead of the Connect form. Only fills what is empty.
pub fn seed_settings(store: &crate::settings::Store) {
    if std::env::var_os("WINKU_FAUX_SCRIPT").is_none() {
        return;
    }
    let current = store.get();
    if current.provider.as_ref().is_some_and(|p| !p.is_null()) && current.main.is_some() {
        return;
    }
    let result = store.update(|settings| {
        settings.provider = Some(json!({ "kind": "catalog", "id": "winku-faux" }));
        settings.main = serde_json::from_value(json!({ "id": "faux-1", "thinking": "medium" })).ok();
    });
    if let Err(e) = result {
        eprintln!("winku: could not prepare the dev settings: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_array_is_the_steps() {
        let options = parse_script(r#"[{ "thinking": "hm", "text": "hi" }]"#).unwrap();
        assert_eq!(options["replies"][0]["text"], "hi");
        assert_eq!(options["tokensPerSecond"], 30);
        assert_eq!(options["reasoning"], true);
    }

    #[test]
    fn an_object_may_set_the_speed() {
        let options =
            parse_script(r#"{ "tokensPerSecond": 12, "replies": [{ "text": "a" }] }"#).unwrap();
        assert_eq!(options["tokensPerSecond"], 12);
        assert_eq!(options["replies"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn bad_scripts_say_why() {
        assert!(parse_script("nope").unwrap_err().contains("JSON"));
        assert!(parse_script("5").is_err());
        assert!(parse_script(r#"{ "replies": 3 }"#).is_err());
        assert!(parse_script(r#"{ "tokensPerSecond": 3 }"#).is_err());
    }

    #[test]
    fn the_dev_data_dir_is_apart_from_the_real_one() {
        let os = Path::new("data");
        assert_eq!(resolve_data_dir(os, None, false), os.join("winku"));
        assert_eq!(resolve_data_dir(os, None, true), os.join("winku-dev"));
        assert_eq!(resolve_data_dir(os, Some("x".into()), true), PathBuf::from("x"));
        assert_eq!(resolve_data_dir(os, Some("".into()), false), os.join("winku"));
    }

    #[test]
    fn configure_swaps_in_the_scripted_model() {
        let faux = parse_script("[]").unwrap();
        let base = json!({ "type": "configure", "provider": { "kind": "catalog", "id": "anthropic" }, "askBeforeRunning": true });
        let message = faux_configure(Some(base), Path::new("d"), &faux);
        assert_eq!(message["provider"]["id"], "winku-faux");
        assert_eq!(message["askBeforeRunning"], true);
        assert_eq!(message["faux"]["reasoning"], true);
        assert_eq!(faux_configure(None, Path::new("d"), &faux)["type"], "configure");
    }
}
