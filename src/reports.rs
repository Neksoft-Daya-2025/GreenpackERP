use super::*;
use chrono::NaiveDate;
use deadpool_postgres::Transaction;

fn range(scope: &Scope, today: NaiveDate) -> Result<(NaiveDate, NaiveDate)> {
    let parse = |s: &Option<String>, default| match s {
        Some(s) => s
            .parse::<NaiveDate>()
            .map_err(|_| bad("Invalid report date")),
        None => Ok(default),
    };
    let end = parse(&scope.end, today)?;
    if end < NaiveDate::from_ymd_opt(1900, 1, 1).unwrap() || end > today {
        return Err(bad("Choose an end date through today in Bucharest"));
    }
    let start = parse(&scope.start, end - Duration::days(89))?;
    if start > end || (end - start).num_days() >= 366 {
        return Err(bad("Choose an inclusive period of 1 to 366 days"));
    }
    Ok((start, end))
}

pub async fn read(
    tx: &Transaction<'_>,
    scope: &Scope,
    branches: &[Value],
    active: &Value,
) -> Result<Value> {
    let allowed = |v: &Value| finance::access(v["role"].as_str().unwrap_or_default());
    if !allowed(active) {
        return Err(denied());
    }
    let b = number(&active["id"])?;
    let ids = branches
        .iter()
        .filter(|v| {
            allowed(v)
                && (v["id"] == b
                    || (scope.group == Some(true) && active["demo"] == false && v["demo"] == false))
        })
        .map(|v| number(&v["id"]))
        .collect::<Result<Vec<_>>>()?;
    let day: String = tx
        .query_one(
            "SELECT (now() AT TIME ZONE 'Europe/Bucharest')::date::text",
            &[],
        )
        .await?
        .get(0);
    let (start, end) = range(scope, day.parse().map_err(|_| bad("Calendar unavailable"))?)?;
    tx.batch_execute("SET LOCAL statement_timeout = '20s'")
        .await?;
    if let Some(kind) = &scope.source {
        let offset = scope.offset.unwrap_or_default();
        if !(0..=10_000_000).contains(&offset)
            || !matches!(
                kind.as_str(),
                "All"
                    | "Receipt"
                    | "Sorting"
                    | "Dispatch"
                    | "Invoice"
                    | "Adjustment"
                    | "Settlement"
                    | "Fleet"
                    | "Payroll"
            )
        {
            return Err(bad("Invalid source filter"));
        }
        return Ok(tx
            .query_one(
                include_str!("report_sources.sql"),
                &[&b, &start.to_string(), &end.to_string(), &kind, &offset],
            )
            .await?
            .get(0));
    }
    Ok(tx
        .query_one(
            include_str!("reports.sql"),
            &[&ids, &b, &start.to_string(), &end.to_string()],
        )
        .await?
        .get(0))
}
