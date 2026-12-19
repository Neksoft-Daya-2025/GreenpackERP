//! Local bridge from a line-oriented serial stream or vendor adapter to Greenpack.
use chrono::{NaiveDateTime, Utc};
use serde_json::{Value, json};
use std::{
    env,
    io::{self, BufRead, BufReader, Write},
    net::TcpStream,
    time::Duration,
};

fn degrees(raw: &str, side: &str, latitude: bool) -> Option<f64> {
    let raw = raw.parse::<f64>().ok()?;
    let min = raw % 100.;
    if !(0.0..60.0).contains(&min) {
        return None;
    }
    let dd = (raw / 100.).floor() + min / 60.;
    if dd > if latitude { 90. } else { 180. } {
        return None;
    }
    match (side, latitude) {
        ("N", true) | ("E", false) => Some(dd),
        ("S", true) | ("W", false) => Some(-dd),
        _ => None,
    }
}
fn rmc(line: &str) -> Option<Value> {
    let (sentence, checksum) = line.strip_prefix('$')?.split_once('*')?;
    if checksum.len() != 2
        || sentence.bytes().fold(0u8, |a, b| a ^ b) != u8::from_str_radix(checksum, 16).ok()?
    {
        return None;
    }
    let f: Vec<_> = sentence.split(',').collect();
    if f.len() < 10 || !matches!(f[0], "GPRMC" | "GNRMC") || f[2] != "A" {
        return None;
    }
    let time =
        NaiveDateTime::parse_from_str(&format!("{} {}", f[9], f[1]), "%d%m%y %H%M%S%.f").ok()?;
    let lat = degrees(f[3], f[4], true)?;
    let lon = degrees(f[5], f[6], false)?;
    let speed = f[7].parse::<f64>().ok()? * 1.852;
    if !(0.0..=400.).contains(&speed) {
        return None;
    }
    Some(json!({"lat":lat,"lon":lon,"speed":speed,"measured":time.and_utc().to_rfc3339()}))
}
fn scale(line: &str) -> Option<u32> {
    let weight = line
        .strip_prefix("ST,GS,")?
        .strip_suffix("kg")?
        .trim()
        .trim_start_matches('+')
        .trim();
    if weight.is_empty() || !weight.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    weight.parse().ok()
}
fn send(port: u16, key: &str, value: Value) -> io::Result<()> {
    let payload = value.to_string();
    if let Some(path) = env::var_os("GP_SOCKET") {
        let stream = std::os::unix::net::UnixStream::connect(path)?;
        stream.set_read_timeout(Some(Duration::from_secs(5)))?;
        stream.set_write_timeout(Some(Duration::from_secs(5)))?;
        return transmit(stream, "localhost:8443", key, &payload);
    }
    let stream = TcpStream::connect(("127.0.0.1", port))?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    transmit(stream, &format!("127.0.0.1:{port}"), key, &payload)
}
fn transmit(
    mut stream: impl io::Read + Write,
    host: &str,
    key: &str,
    payload: &str,
) -> io::Result<()> {
    write!(
        stream,
        "POST /telemetry HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {key}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    )?;
    let mut status = String::new();
    BufReader::new(stream).read_line(&mut status)?;
    if !status.starts_with("HTTP/1.1 200 ") {
        return Err(io::Error::other(format!(
            "Reading rejected: {}",
            status.trim()
        )));
    }
    println!("Accepted");
    Ok(())
}
fn bin(line: &str, calibration: Option<(f64, f64)>) -> Option<Value> {
    let mut fields = line.split(',');
    let kind = fields.next()?;
    let value = fields.next()?.parse::<f64>().ok()?;
    let fill = match kind {
        "BIN" => value,
        "MM" => {
            let (empty, full) = calibration?;
            if !(full..=empty).contains(&value) {
                return None;
            }
            (100. * (empty - value) / (empty - full)).clamp(0., 100.)
        }
        _ => return None,
    };
    let battery = match fields.next() {
        Some(raw) => Some(raw.parse::<f64>().ok()?),
        None => None,
    };
    if fields.next().is_some()
        || !(0.0..=100.).contains(&fill)
        || battery.is_some_and(|v| !(0.0..=100.).contains(&v))
    {
        return None;
    }
    Some(json!({"fill":fill,"battery":battery,"measured":Utc::now().to_rfc3339()}))
}
fn main() -> io::Result<()> {
    let mode = env::args()
        .nth(1)
        .expect("Pass gps, scale, auto-scale or bin");
    assert!(
        matches!(mode.as_str(), "gps" | "scale" | "auto-scale" | "bin"),
        "Pass gps, scale, auto-scale or bin"
    );
    let key = env::var("GP_DEVICE_KEY").expect("Set GP_DEVICE_KEY");
    assert!(
        key.len() == 64 && key.bytes().all(|c| c.is_ascii_hexdigit()),
        "Invalid device key"
    );
    let port = env::var("PORT")
        .unwrap_or_else(|_| "8787".into())
        .parse()
        .expect("Invalid port");
    let calibration = if mode == "bin"
        && (env::var_os("GP_EMPTY_MM").is_some() || env::var_os("GP_FULL_MM").is_some())
    {
        let distance = |key| {
            env::var(key)
                .ok()
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|x| x.is_finite() && *x >= 0.)
                .expect("Set both GP_EMPTY_MM and GP_FULL_MM")
        };
        let (empty, full) = (distance("GP_EMPTY_MM"), distance("GP_FULL_MM"));
        assert!(empty > full, "Empty distance must exceed full distance");
        Some((empty, full))
    } else {
        None
    };
    let auto = mode == "auto-scale";
    let mut last_zero: Option<std::time::Instant> = None;
    let mut last = None;
    for line in io::stdin().lock().lines() {
        let line = line?;
        if mode == "bin" {
            if let Some(reading) = bin(line.trim(), calibration) {
                send(port, &key, reading)?
            } else {
                eprintln!("Invalid bin frame")
            }
        } else if mode == "gps" {
            if let Some(packet) = rmc(line.trim()) {
                send(port, &key, packet)?
            }
        } else if let Some(kg) = scale(line.trim()) {
            if kg == 0 {
                if auto && last_zero.is_none_or(|t| t.elapsed() >= Duration::from_secs(3)) {
                    send(
                        port,
                        &key,
                        json!({"automatic":true,"stable":true,"kg":0,"measured":Utc::now().to_rfc3339()}),
                    )?;
                    last_zero = Some(std::time::Instant::now());
                }
                last = None;
                continue;
            }
            if last.is_none() {
                send(
                    port,
                    &key,
                    json!({"automatic":auto,"stable":true,"kg":kg,"measured":Utc::now().to_rfc3339()}),
                )?;
                last_zero = None;
                last = Some(kg);
            }
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fill_frames() {
        assert_eq!(bin("BIN,82.5,14", None).unwrap()["fill"], 82.5);
        assert_eq!(bin("MM,300", Some((1100., 100.))).unwrap()["fill"], 80.);
        for frame in ["BIN,101", "BIN,NaN", "BIN,42,-1", "MM,300", "FILL,34"] {
            assert!(bin(frame, None).is_none())
        }
        assert!(bin("MM,1200", Some((1100., 100.))).is_none());
    }
    #[test]
    fn stable_only() {
        assert_eq!(scale("ST,GS,+ 006000kg"), Some(6000));
        for invalid in [
            "US,GS,+450kg",
            "ST,NT,+400kg",
            "ST,GS,+400lb",
            "ST,GS,-100kg",
            "ST,GS,20.1kg",
        ] {
            assert_eq!(scale(invalid), None);
        }
    }
    #[test]
    fn valid_position_only() {
        let line = "$GPRMC,123519,A,4807.038,N,01131.000,E,022.4,084.4,230394,003.1,W*6A";
        let packet = rmc(line).unwrap();
        assert!((packet["lat"].as_f64().unwrap() - 48.1173).abs() < 0.00001);
        assert!(rmc(&line.replace("6A", "00")).is_none());
        assert!(degrees("1890", "N", true).is_none());
    }
}
