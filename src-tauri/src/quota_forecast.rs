use serde_json::{json, Value};
use std::collections::VecDeque;

const MINUTE: u64 = 60_000;
const HOUR: u64 = 60 * MINUTE;
const FRESH_MS: u64 = 5 * MINUTE;

#[derive(Clone, Copy)]
struct Sample {
    at: u64,
    remaining: f64,
    reset: Option<u64>,
}

#[derive(Default)]
struct Window(VecDeque<Sample>);

impl Window {
    fn observe(&mut self, point: Sample) {
        if let Some(last) = self.0.back() {
            let cycle_changed = last.reset.is_some_and(|reset| point.at >= reset)
                || last.reset.zip(point.reset)
                    .is_some_and(|(a, b)| a.abs_diff(b) > 2 * MINUTE)
                || point.remaining > last.remaining || point.at < last.at;
            if cycle_changed {
                self.0.clear();
            } else if point.at == last.at {
                return;
            }
        }
        self.0.retain(|sample| point.at.saturating_sub(sample.at) <= HOUR);
        if self.0.len() == 361 {
            self.0.pop_front();
        }
        self.0.push_back(point);
    }

    fn snapshot(&self, now: u64) -> Value {
        let Some(last) = self.0.back().filter(|last| {
            last.at <= now && now - last.at <= FRESH_MS && last.reset.is_none_or(|reset| reset > now)
        }) else { return Value::Null; };
        let rate = self.0.front().and_then(|first| {
            let interval = last.at - first.at;
            (interval >= FRESH_MS).then(|| (first.remaining - last.remaining) * HOUR as f64 / interval as f64)
        });
        let eta = if last.remaining == 0.0 { Some(0) } else {
            rate.filter(|rate| *rate > 0.0)
                .map(|rate| (last.remaining / rate * HOUR as f64).ceil())
                .filter(|ms| ms.is_finite() && *ms <= 30.0 * 24.0 * HOUR as f64)
                .map(|ms| last.at + ms as u64)
        };
        json!({
            "remaining": last.remaining, "rate": rate, "etaAt": eta,
            "resetAt": last.reset, "observedAt": last.at,
        })
    }
}

fn reset_time(at: u64, text: &str) -> Option<u64> {
    let trimmed = text.trim().trim_start_matches('<').trim();
    let mut rest = trimmed.strip_suffix("后重置")?.trim();
    if rest.is_empty() {
        return None;
    }
    let mut total_ms = 0_u64;
    for (unit, multiplier_ms) in [("天", 24 * HOUR), ("小时", HOUR), ("分钟", MINUTE), ("秒", 1_000_u64)] {
        if let Some((amount, tail)) = rest.split_once(unit) {
            let n = amount.trim().parse::<u64>().ok()?;
            total_ms = total_ms.checked_add(n.checked_mul(multiplier_ms)?)?;
            rest = tail.trim();
        }
    }
    (rest.is_empty() && total_ms > 0 && total_ms <= 8 * 24 * HOUR).then(|| at + total_ms)
}

#[derive(Default)]
pub struct QuotaForecast {
    pools: [[Window; 2]; 2],
}

impl QuotaForecast {
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    pub fn observe(&mut self, quota: &Value, now: u64) {
        if quota["online"] != true || quota["cached"] == true || quota["stale"] == true {
            return;
        }
        let Some(at) = quota["fetchedAt"].as_u64().or_else(|| quota["observedAt"].as_u64())
            .filter(|at| *at <= now && now - at <= FRESH_MS) else { return; };
        for (index, pool) in [quota.get("gemini").unwrap_or(quota), &quota["claudeGpt"]].into_iter().enumerate() {
            for (period, (key, reset)) in [("fiveHour", "fiveHourReset"), ("weekly", "weeklyReset")].into_iter().enumerate() {
                let samples = &mut self.pools[index][period];
                if let Some(remaining) = pool[key].as_f64().filter(|value| (0.0..=100.0).contains(value)) {
                    samples.observe(Sample {
                        at, remaining, reset: pool[reset].as_str().and_then(|text| reset_time(at, text)),
                    });
                } else {
                    samples.0.clear();
                }
            }
        }
    }

    pub fn snapshot(&self, quota: &Value, now: u64) -> Value {
        if quota["online"] != true || quota["cached"] == true || quota["stale"] == true {
            return Value::Null;
        }
        let [gemini, claude] = self.pools.each_ref().map(|windows| {
            json!({"fiveHour": windows[0].snapshot(now), "weekly": windows[1].snapshot(now)})
        });
        json!({"gemini": gemini, "claudeGpt": claude})
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cold_zero_full_burn_and_rollover() {
        let mut window = Window::default();
        let start = HOUR;
        let observe = |window: &mut Window, minute, remaining, reset| {
            window.observe(Sample { at: start + minute * MINUTE, remaining, reset: Some(start + reset * MINUTE) });
        };
        assert!(window.snapshot(start).is_null());
        observe(&mut window, 0, 100.0, 30);
        assert!(window.snapshot(start)["rate"].is_null());
        observe(&mut window, 5, 100.0, 30);
        assert_eq!(window.snapshot(start + 5 * MINUTE)["rate"], 0.0);
        assert!(window.snapshot(start + 5 * MINUTE)["etaAt"].is_null());
        observe(&mut window, 10, 50.0, 30);
        assert_eq!(window.snapshot(start + 10 * MINUTE)["rate"], 300.0);
        observe(&mut window, 30, 25.0, 330);
        assert!(window.snapshot(start + 30 * MINUTE)["rate"].is_null());
        observe(&mut window, 35, 0.0, 330);
        assert_eq!(window.snapshot(start + 35 * MINUTE)["etaAt"], 0);
        assert!(window.snapshot(start + 42 * MINUTE).is_null());
        assert_eq!(reset_time(start, "1天2小时3分钟后重置"), Some(start + 1563 * MINUTE));
        assert_eq!(reset_time(start, "45秒后重置"), Some(start + 45_000));
        assert_eq!(reset_time(start, "<1分钟后重置"), Some(start + MINUTE));
        assert_eq!(reset_time(start, "后重置"), None);
        assert_eq!(reset_time(start, "9天后重置"), None);
        assert_eq!(reset_time(start, "满额"), None);
    }

    #[test]
    fn pools_are_independent_and_stale_values_are_excluded() {
        let mut forecast = QuotaForecast::default();
        let quota = json!({"online":true,"observedAt":HOUR,"fiveHour":80,"weekly":90,
            "claudeGpt":{"fiveHour":0,"weekly":70}});
        forecast.observe(&quota, HOUR);
        assert_eq!(forecast.snapshot(&quota,HOUR)["claudeGpt"]["fiveHour"]["remaining"],0.0);
        assert_eq!(forecast.snapshot(&quota,HOUR)["gemini"]["fiveHour"]["remaining"],80.0);
        let mut stale = quota;
        stale["stale"] = json!(true);
        assert!(forecast.snapshot(&stale,HOUR).is_null());
    }
}
