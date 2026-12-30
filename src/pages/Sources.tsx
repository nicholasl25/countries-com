type Source = {
  use: string
  name: string
  href: string
  usedFor: string
  credit: string
  license: string
}

const SOURCES: Source[] = [
  {
    use: 'People',
    name: 'GHS-POP R2023A (2025)',
    href: 'https://human-settlement.emergency.copernicus.eu/ghs_pop2023.php',
    usedFor: '~1 km resident population grid',
    credit: 'European Commission JRC',
    license: 'CC BY 4.0',
  },
  {
    use: 'Forest',
    name: 'ESA CCI Biomass v7',
    href: 'https://climate.esa.int/en/projects/biomass/data/',
    usedFor: 'Global aboveground biomass (Mg/ha)',
    credit: 'ESA Climate Change Initiative',
    license: 'See ESA CCI terms',
  },
  {
    use: 'Lights',
    name: 'VIIRS Nighttime Lights VNL v2.2',
    href: 'https://eogdata.mines.edu/products/vnl/',
    usedFor: '2023 annual average_masked radiance',
    credit: 'Earth Observation Group, Payne Institute',
    license: 'EOG terms',
  },
  {
    use: 'Cows',
    name: 'EDGAR 2025 — enteric fermentation (ENF) CH₄',
    href: 'https://edgar.jrc.ec.europa.eu/dataset_ghg2025',
    usedFor: '0.1° emissions grid (livestock proxy)',
    credit: 'European Commission JRC',
    license: 'EDGAR / JRC',
  },
  {
    use: 'Time travel',
    name: 'CShapes 2.0',
    href: 'https://icr.ethz.ch/data/cshapes/',
    usedFor: 'Historical borders (1886–2019)',
    credit: 'Schvitz et al. 2022, ETH Zürich',
    license: 'See CShapes',
  },
  {
    use: 'Time travel',
    name: 'HYDE 3.2.1',
    href: 'https://doi.org/10.17026/dans-25g-gez3',
    usedFor: '~9 km historical population',
    credit: 'Klein Goldewijk et al. 2017, PBL / Utrecht',
    license: 'CC0',
  },
  {
    use: 'Borders',
    name: 'world-atlas',
    href: 'https://github.com/topojson/world-atlas',
    usedFor: 'Country outlines (Natural Earth 1:50m)',
    credit: 'TopoJSON / Natural Earth',
    license: 'Public domain / Natural Earth',
  },
  {
    use: 'Borders',
    name: 'us-atlas',
    href: 'https://github.com/topojson/us-atlas',
    usedFor: 'US state outlines',
    credit: 'TopoJSON / US Census',
    license: 'Public domain',
  },
  {
    use: 'Borders',
    name: 'Natural Earth',
    href: 'https://www.naturalearthdata.com/',
    usedFor: 'Canada provinces and UK nations (1:50m)',
    credit: 'Natural Earth',
    license: 'Public domain',
  },
  {
    use: 'Capitals',
    name: 'Natural Earth populated places',
    href: 'https://www.naturalearthdata.com/',
    usedFor: 'Capital city coordinates and population (1:10m)',
    credit: 'Natural Earth',
    license: 'Public domain',
  },
  {
    use: 'Capitals',
    name: 'Wikipedia',
    href: 'https://en.wikipedia.org/',
    usedFor: 'Capital city photos after a Capitals guess',
    credit: 'Wikipedia / Wikimedia Commons',
    license: 'CC BY-SA',
  },
]

export function Sources() {
  return (
    <div className="sources rise">
      <h1 className="sources-title">Data sources</h1>
      <p className="instruction">
        Everything these games weigh or draw. Dataset names link to the originals.
      </p>

      <div className="sources-table-wrap">
        <table className="sources-table">
          <thead>
            <tr>
              <th scope="col">Use</th>
              <th scope="col">Dataset</th>
              <th scope="col">What it provides</th>
              <th scope="col">Credit</th>
              <th scope="col">License</th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((s) => (
              <tr key={s.href}>
                <td>{s.use}</td>
                <td>
                  <a className="sources-link" href={s.href} target="_blank" rel="noreferrer">
                    {s.name}
                  </a>
                </td>
                <td>{s.usedFor}</td>
                <td>{s.credit}</td>
                <td>{s.license}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
