// Separate, operator-run ANAF client. The web process never holds OAuth credentials.
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Write,
    os::unix::fs::OpenOptionsExt,
    process::{Command, Stdio},
};

fn endpoint(mode: &str, operation: &str, id: &str) -> Result<String, String> {
    if !matches!(mode, "test" | "prod")
        || id.is_empty()
        || id.len() > 20
        || !id.bytes().all(|n| n.is_ascii_digit())
    {
        return Err("Check environment and numeric identifier".into());
    }
    let suffix = match operation {
        "upload" => format!("upload?standard=UBL&cif={id}"),
        "status" => format!("stareMesaj?id_incarcare={id}"),
        "download" => format!("descarcare?id={id}"),
        _ => return Err("Choose upload, status or download".into()),
    };
    Ok(format!("https://api.anaf.ro/{mode}/FCTEL/rest/{suffix}"))
}
fn run(args: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    let [mode, op, id, out, extra @ ..] = args else {
        return Err("Usage  efactura test|prod upload|status|download NUMERIC_ID OUTPUT [XML_FILE [REVIEWED_SHA256]]".into());
    };
    let url = endpoint(mode, op, id)?;
    let mut curl = Command::new("/usr/bin/curl");
    curl.env_clear().args([
        "-q",
        "--silent",
        "--show-error",
        "--fail",
        "--max-time",
        "90",
        "--proto",
        "=https",
        "--config",
        "-",
    ]);
    let mut body = String::new();
    if op == "upload" {
        let path = extra.first().ok_or("Select a reviewed XML file")?;
        let data = fs::read(path)?;
        let xml = std::str::from_utf8(&data)?;
        let seller = xml
            .split_once("<cac:AccountingSupplierParty>")
            .and_then(|(_, s)| s.split_once("</cac:AccountingSupplierParty>"))
            .ok_or("Expected Greenpack UBL")?
            .0;
        if !xml.starts_with("<?xml ")
            || !seller.contains(&format!("<cbc:CompanyID>RO{id}</cbc:CompanyID>"))
            || xml.contains("<!DOCTYPE")
        {
            return Err("Check supplier CUI and UBL file".into());
        }
        if mode == "prod" && extra.get(1) != Some(&format!("{:x}", Sha256::digest(&data))) {
            return Err("Production requires the SHA-256 of the reviewed file".into());
        }
        // Use curl's quoted config syntax on stdin. No token or XML in argv or temp files.
        if data.len() > 4_000_000 || xml.contains(char::from(0)) {
            return Err("Check XML size and encoding".into());
        }
        body = format!("data-binary = {}\n", serde_json::to_string(xml)?);
        curl.args(["--header", "Content-Type: text/plain"]);
    } else if !extra.is_empty() {
        return Err("Unexpected arguments".into());
    }
    let token = env::var("ANAF_ACCESS_TOKEN")
        .map_err(|_| "Supply ANAF_ACCESS_TOKEN privately to this process")?;
    if token.is_empty()
        || !token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-._~+/=".contains(&b))
    {
        return Err("Invalid OAuth token format".into());
    }
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(out)?;
    let mut process = curl
        .arg(url)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    write!(
        process.stdin.take().unwrap(),
        "header = \"Authorization: Bearer {token}\"\n{body}"
    )?;
    let response = process.wait_with_output()?;
    if !response.status.success() {
        return Err("Request failed. Check SPV for an existing submission before retrying.".into());
    }
    file.write_all(&response.stdout)?;
    eprintln!("Saved {mode} response. Review ANAF status separately.");
    Ok(())
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    run(&env::args().skip(1).collect::<Vec<_>>())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn allowlisted_routes() {
        assert_eq!(
            endpoint("test", "upload", "123").unwrap(),
            "https://api.anaf.ro/test/FCTEL/rest/upload?standard=UBL&cif=123"
        );
        assert!(endpoint("prod", "status", "123&x=2").is_err());
        assert!(endpoint("../", "download", "123").is_err());
        assert!(endpoint("prod", "other", "123").is_err());
    }
}
