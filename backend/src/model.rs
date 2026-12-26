use super::{Error, Result};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Serialize, FromRow)]
pub struct Category {
    id: i64,
    name: String,
    sort_order: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewCategory {
    pub name: String,
}
#[derive(Serialize, FromRow)]
pub struct Recipe {
    id: i64,
    title: String,
    category_id: i64,
    favorite: bool,
    archived_at: Option<String>,
    created_at: String,
    version_no: i64,
    pub version_id: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub favorite: Option<bool>,
    pub archived: Option<bool>,
}

#[derive(Serialize, Deserialize, FromRow)]
#[serde(deny_unknown_fields)]
pub struct Ingredient {
    pub name: String,
    pub amount: Option<String>,
    pub amount_text: Option<String>,
    pub unit: Option<String>,
    pub prep: Option<String>,
    pub note: Option<String>,
    pub safety_critical: Option<bool>,
}
#[derive(Serialize, Deserialize, FromRow)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub instruction: String,
    pub duration: Option<String>,
    pub duration_unit: Option<String>,
    pub temperature: Option<String>,
    pub temperature_unit: Option<String>,
}

#[derive(Serialize, Deserialize, FromRow)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    #[sqlx(default)]
    #[serde(skip_serializing)]
    pub base_version_no: Option<i64>,
    pub title: String,
    pub category_id: i64,
    pub description: Option<String>,
    pub yield_amount: Option<String>,
    pub yield_unit: Option<String>,
    pub yield_text: Option<String>,
    pub equipment: Option<String>,
    pub source: Option<String>,
    pub notes: Option<String>,
    #[sqlx(skip)]
    pub tags: Option<Vec<String>>,
    #[sqlx(skip)]
    pub ingredients: Option<Vec<Ingredient>>,
    #[sqlx(skip)]
    pub steps: Option<Vec<Step>>,
}

#[derive(Serialize, FromRow)]
pub struct Version {
    pub id: i64,
    recipe_id: i64,
    version_no: i64,
    created_at: String,
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub draft: Draft,
}

fn decimal(value: &str, signed: bool) -> bool {
    let v = if signed {
        value.strip_prefix('-').unwrap_or(value)
    } else {
        value
    };
    let mut parts = v.split('.');
    let digits = |x: &str| !x.is_empty() && x.bytes().all(|c| c.is_ascii_digit());
    digits(parts.next().unwrap_or_default())
        && parts.next().is_none_or(digits)
        && parts.next().is_none()
        && (signed || v.bytes().any(|c| matches!(c, b'1'..=b'9')))
}

impl Draft {
    pub fn validate(&self, revision: bool) -> Result<()> {
        if self.title.trim().is_empty() || self.category_id <= 0 {
            return Err(Error::Invalid(
                "A title and positive category ID are required",
            ));
        }
        if revision != self.base_version_no.is_some() || self.base_version_no.is_some_and(|v| v < 1)
        {
            return Err(Error::Invalid(
                "Supply a positive base_version_no only for revisions",
            ));
        }
        if self
            .yield_amount
            .as_deref()
            .is_some_and(|v| !decimal(v, false))
        {
            return Err(Error::Invalid("Yield must be a positive decimal"));
        }
        let mut seen = std::collections::HashSet::new();
        for tag in self.tags.iter().flatten() {
            if tag.trim().is_empty() || !seen.insert(tag.trim().to_lowercase()) {
                return Err(Error::Invalid("Use distinct, nonempty tags"));
            }
        }
        for i in self.ingredients.iter().flatten() {
            if i.name.trim().is_empty() {
                return Err(Error::Invalid("Ingredient name is required"));
            }
            if i.amount.as_deref().is_some_and(|v| !decimal(v, false)) {
                return Err(Error::Invalid(
                    "Ingredient amount must be a positive decimal. Use amount_text for free-form amounts.",
                ));
            }
        }
        for s in self.steps.iter().flatten() {
            if s.instruction.trim().is_empty() {
                return Err(Error::Invalid("Step instruction is required"));
            }
            match (&s.duration, &s.duration_unit) {
                (None, None) => (),
                (Some(n), Some(u))
                    if decimal(n, false)
                        && matches!(
                            u.to_lowercase().as_str(),
                            "s" | "sec"
                                | "seconds"
                                | "second"
                                | "min"
                                | "minute"
                                | "minutes"
                                | "h"
                                | "hr"
                                | "hour"
                                | "hours"
                                | "d"
                                | "day"
                                | "days"
                        ) =>
                {
                    ()
                }
                _ => {
                    return Err(Error::Invalid(
                        "Supply a positive duration and s, min, h or d",
                    ));
                }
            }
            match (&s.temperature, &s.temperature_unit) {
                (None, None) => (),
                (Some(n), Some(u))
                    if decimal(n, true)
                        && matches!(u.to_uppercase().as_str(), "F" | "C" | "°F" | "°C") =>
                {
                    ()
                }
                _ => return Err(Error::Invalid("Supply a decimal temperature and F or C")),
            }
        }
        Ok(())
    }

    // SQLite NOCASE is ASCII-only. Index the same Unicode lowercase mapping we search.
    pub fn search_text(&self) -> String {
        std::iter::once(&self.title)
            .chain(self.description.iter())
            .chain(self.tags.iter().flatten())
            .chain(self.ingredients.iter().flatten().map(|i| &i.name))
            .map(|s| s.to_lowercase())
            .collect::<Vec<_>>()
            .join("\n")
    }
}
