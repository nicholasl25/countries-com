# Caption templates — Countries-CoM reels

Customize these for the channel. `post_reel.py` fills `{placeholders}` from the filename
(`united-states-1890-2025.webm` → name United States, years 1890–2025).

## Title templates

Pick the first pattern (or pass `--title`):

```
{name}'s population drift {fromYear}-{toYear} #Shorts
Watch {name}'s population center drift {fromYear}–{toYear} #Shorts
{name}: where the people moved ({fromYear}→{toYear}) #Shorts
The center of mass of {name}, {fromYear} to {toYear} #Shorts
```

**Constraints:** ≤100 chars, include `#Shorts` in title or description.

## Description template

```
How {name}'s population center of mass shifted from {fromYear} to {toYear} — the balance point on the map if everyone weighed the same.

Play the map game: https://countries-com.com

#Shorts #geography #dataviz #population #maps #history #{nameTag}
```

## Placeholder rules

| Key | Source | Example |
|-----|--------|---------|
| `{name}` | Territory id, title-cased | `United States` |
| `{nameTag}` | Alphanumeric-only name | `UnitedStates` |
| `{fromYear}` / `{toYear}` | Trailing years in filename | `1890` / `2025` |
| `{territoryId}` | Slug | `united-states` |

## Channel settings

```yaml
channel_name: "Countries-CoM"
default_privacy: public
category_id: "27"          # 27 = Education
made_for_kids: false
tags: geography,dataviz,population,maps,shorts,history
```
