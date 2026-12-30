# Caption templates for Countries-CoM reels

Customize these for the channel. `post_reel.py` fills `{placeholders}` from the filename
(`united-states-1890-2025.webm` becomes name United States, years 1890-2025).

When a reel is recorded, one variant is picked at random and saved beside the video
as `*.caption.json`. Posting reuses that saved title and body unless you override it.
**Reset caption** in the studio picks a new variant. Hashtags are rolled fresh each
time the studio loads a draft; the trailing hashtag line in each template is only a
typical example.

## CoM caption variants

Each fenced block is one title plus its description.

```
title: {name}'s population drift {fromYear}-{toYear} #Shorts

How {name}'s population center of mass shifted from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #dataviz #population #maps #history #{nameTag}
```

```
title: Watch {name}'s population center drift from {fromYear} to {toYear} #Shorts

This is the balance point on the map of {name}, as if every person weighed the same.

From {fromYear} to {toYear}, that point moves as people move.

Play Countries-CoM: https://countries-com.com

#Shorts #maps #population #geography #history #dataviz #{nameTag}
```

```
title: {name}: where the people moved, {fromYear} to {toYear} #Shorts

Follow {name}'s population center of mass across more than a century.

Each frame is a real population snapshot, not a guess.

Guess the center yourself: https://countries-com.com

#Shorts #geography #history #maps #population #{nameTag}
```

```
title: The center of mass of {name}, {fromYear} to {toYear} #Shorts

If everyone in {name} counted equally, this is where the country would balance.

Watch that point travel from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #dataviz #maps #population #geography #{nameTag}
```

```
title: How {name}'s population center moved, {fromYear} to {toYear} #Shorts

{name}'s people did not stay put. The orange dot is the population center of mass.

See how far it drifted between {fromYear} and {toYear}.

https://countries-com.com

#Shorts #population #maps #history #geography #dataviz #{nameTag}
```

```
title: {name} population map, {fromYear} to {toYear} #Shorts

A century of population change in {name}, drawn as a moving center of mass.

Brighter heat means more people. The dot is the balance point.

Try the daily game: https://countries-com.com

#Shorts #maps #geography #population #history #{nameTag}
```

```
title: Tracking {name}'s people from {fromYear} to {toYear} #Shorts

Where did {name}'s population lean over time?

This reel follows the center of mass from {fromYear} through {toYear}.

Play Countries-CoM: https://countries-com.com

#Shorts #history #geography #maps #population #dataviz #{nameTag}
```

```
title: Where {name}'s population balanced, {fromYear} to {toYear} #Shorts

The population geocenter of {name}, year by year.

Same idea as the map game: find the spot that balances everyone.

https://countries-com.com

#Shorts #population #dataviz #maps #geography #{nameTag}
```

## Change caption variants

Used for population-change reels (`*-change-1975-2025.webm`).

```
title: {name}'s population change {fromYear}-{toYear} #Shorts

Where {name}'s population grew (green) and shrank (red) from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #dataviz #population #maps #history #{nameTag}
```

```
title: Where {name} grew and shrank, {fromYear} to {toYear} #Shorts

Green cells gained people. Red cells lost people.

This is {name} from {fromYear} to {toYear}.

Play Countries-CoM: https://countries-com.com

#Shorts #maps #population #geography #dataviz #{nameTag}
```

```
title: {name} population gains and losses, {fromYear}-{toYear} #Shorts

A map of where {name} added people and where it emptied out.

Compare {fromYear} with {toYear}.

Guess the population center: https://countries-com.com

#Shorts #geography #history #maps #population #{nameTag}
```

```
title: How {name}'s population shifted, {fromYear} to {toYear} #Shorts

Not every part of {name} changed the same way.

Watch the gains in green and the losses in red from {fromYear} to {toYear}.

https://countries-com.com

#Shorts #population #maps #dataviz #geography #{nameTag}
```

```
title: {name} from {fromYear} to {toYear}: growth and decline #Shorts

Population change across {name}, cell by cell.

Green is growth. Red is decline.

Play the map game: https://countries-com.com

#Shorts #maps #history #population #geography #dataviz #{nameTag}
```

```
title: Mapping {name}'s population change, {fromYear} to {toYear} #Shorts

See which parts of {name} grew and which parts shrank.

The totals under the map track the same years.

https://countries-com.com

#Shorts #dataviz #geography #maps #population #{nameTag}
```

## Land use caption variants

Used for land-use reels (`*-landuse-1890-2023.webm`).

```
title: {name} land use {fromYear}-{toYear} #Shorts

Cropland, pasture, and rangeland across {name} from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #landuse #maps #history #{nameTag}
```

```
title: How {name} used its land, {fromYear} to {toYear} #Shorts

Each color is the main land use in that cell.

Watch {name} from {fromYear} to {toYear}.

https://countries-com.com

#Shorts #maps #history #geography #dataviz #{nameTag}
```

```
title: {name}: cropland and grazing, {fromYear}-{toYear} #Shorts

A century of farm and grazing land in {name}.

Play Countries-CoM: https://countries-com.com

#Shorts #geography #maps #history #{nameTag}
```

## Urban caption variants

Used for urban/rural reels (`*-urban-1890-2023.webm`).

```
title: {name} urban and rural {fromYear}-{toYear} #Shorts

Where people in {name} lived in towns and countryside from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #urban #maps #history #{nameTag}
```

```
title: How {name} urbanized, {fromYear} to {toYear} #Shorts

Dark cells lean urban. Light cells lean rural.

Watch the split change from {fromYear} to {toYear}.

https://countries-com.com

#Shorts #maps #population #geography #{nameTag}
```

```
title: {name}: town and country, {fromYear}-{toYear} #Shorts

The urban share of {name}, mapped year by year.

Play Countries-CoM: https://countries-com.com

#Shorts #geography #history #maps #{nameTag}
```

## Elevation caption variants

Used for elevation overlay reels (`*-elevation-1890-2025.webm`).

```
title: {name} elevation and population {fromYear}-{toYear} #Shorts

Population over {name}'s elevation from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #elevation #maps #{nameTag}
```

```
title: Where people sit on {name}'s terrain #Shorts

High ground and low ground under a moving population map.

{fromYear} to {toYear}.

https://countries-com.com

#Shorts #maps #geography #dataviz #{nameTag}
```

## Temperature caption variants

Used for temperature overlay reels (`*-temp-1890-2025.webm`).

```
title: {name} climate and population {fromYear}-{toYear} #Shorts

Population over {name}'s annual temperature from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #climate #maps #{nameTag}
```

```
title: {name} heat map of people and temperature #Shorts

Annual mean temperature stays put. The population does not.

{fromYear} to {toYear}.

https://countries-com.com

#Shorts #climate #maps #geography #{nameTag}
```

## Precipitation caption variants

Used for precipitation overlay reels (`*-precip-1890-2025.webm`).

```
title: {name} rainfall and population {fromYear}-{toYear} #Shorts

Population over {name}'s annual precipitation from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #climate #maps #{nameTag}
```

```
title: {name}: rain and people, {fromYear} to {toYear} #Shorts

Wet and dry country under a moving population map.

Play Countries-CoM: https://countries-com.com

#Shorts #climate #maps #geography #{nameTag}
```

## Temperature change caption variants

Used for temperature-change reels (`*-tempchange-1910-2024.webm`).

```
title: {name} temperature change {fromYear}-{toYear} #Shorts

Where {name} warmed (red) and cooled (blue) from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #climate #maps #{nameTag}
```

```
title: How {name} warmed, {fromYear} to {toYear} #Shorts

A decade-by-decade map of temperature change.

https://countries-com.com

#Shorts #climate #maps #geography #{nameTag}
```

## Precipitation change caption variants

Used for precipitation-change reels (`*-precipchange-1910-2024.webm`).

```
title: {name} rainfall change {fromYear}-{toYear} #Shorts

Where {name} got wetter (blue) and drier (tan) from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #climate #maps #{nameTag}
```

```
title: {name}: wetter and drier, {fromYear}-{toYear} #Shorts

Precipitation change across {name}, decade by decade.

Play Countries-CoM: https://countries-com.com

#Shorts #climate #maps #geography #{nameTag}
```

## Carbon caption variants

Used for carbon reels (`*-carbonchange-2000-2024.webm`).

```
title: {name} carbon emissions {fromYear}-{toYear} #Shorts

Where fossil CO2 in {name} rose (rust) and fell (green) from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #climate #maps #{nameTag}
```

```
title: {name}: fossil CO2, {fromYear} to {toYear} #Shorts

Carbon emissions across {name}, every other year.

Play Countries-CoM: https://countries-com.com

#Shorts #climate #maps #geography #{nameTag}
```

## Region map caption variants

Used for country or state choropleth reels (`world-regions-income-1990-2025.webm`).

```
title: {name} {metric}, {fromYear} to {toYear} #Shorts

Each border is one place. Darker means a higher {metric} figure that year.

Watch {name} from {fromYear} to {toYear}.

Play the map game: https://countries-com.com

#Shorts #geography #maps #dataviz #{nameTag}
```

```
title: How {name} {metric} changed, {fromYear}-{toYear} #Shorts

A map of {metric} across {name}, year by year.

Gray means no figure that year.

https://countries-com.com

#Shorts #maps #geography #dataviz #{nameTag}
```

```
title: {name}: {metric} on the map, {fromYear} to {toYear} #Shorts

{metric} for each country or state, with present-day borders.

From {fromYear} through {toYear}.

Play Countries-CoM: https://countries-com.com

#Shorts #geography #maps #{nameTag}
```

## Placeholder rules

| Key | Source | Example |
|-----|--------|---------|
| `{name}` | Territory id, title-cased | `United States` |
| `{nameTag}` | Alphanumeric-only name | `UnitedStates` |
| `{fromYear}` / `{toYear}` | Trailing years in filename | `1890` / `2025` |
| `{territoryId}` | Slug | `united-states` |

**Constraints:** title at most 100 chars, include `#Shorts` in title or description. No em dashes.

## Channel settings

```yaml
channel_name: "Countries-CoM"
default_privacy: public
category_id: "27"          # 27 = Education
made_for_kids: false
tags: geography,dataviz,population,maps,shorts,history
```
