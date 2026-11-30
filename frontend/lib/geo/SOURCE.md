# India States Map Data Source

- **Dataset:** Data{Meet} Community Maps — India State Boundaries (`States/Admin2.shp`, `.dbf`, `.shx`, `.prj`, `.cpg`)
- **Repository URL:** https://github.com/datameet/maps/tree/master/States
- **Project Documentation:** https://projects.datameet.org/maps/states/
- **Exact Commit Hash Used:** `2c0c306a0c786a83876065a62b7b82646d8a639d` (committed `2021-10-25T02:56:51Z`, message: `"fix: Merged the two Ladhak features (#73)"`)
- **Date Downloaded & Converted:** `2026-11-29`
- **Licences:**
  - Data{Meet} repo README specifies **Creative Commons Attribution 4.0 International (CC BY 4.0)**: https://creativecommons.org/licenses/by/4.0/
  - Data{Meet} project states page specifies **Creative Commons Attribution 2.5 India (CC BY 2.5 IN)**: https://creativecommons.org/licenses/by/2.5/in/
  - Repo root `LICENSE` covers repo tooling under MIT.
- **District Centroid Reference (separate lookup in `district-centroids.ts`):**
  - Approximate district centre coordinates derived from **geoBoundaries `IND-ADM2`** (https://www.geoboundaries.org/api/current/gbOpen/IND/ADM2/, Pathways Data Pvt. Ltd. / `lgdirectory.gov.in`, **ODbL 1.0**: https://opendatacommons.org/licenses/odbl/1-0/) and cross-checked against **Data{Meet} 2011 Districts** (`Districts/Census_2011/2011_Dist.shp`).
- **Conversion & Simplification Commands:**
  - Base layer (`india-states.topo.json`, default view & national/coarse fallback):
    ```bash
    npx --yes mapshaper dm_states_Admin2.shp -filter-fields ST_NM -simplify dp interval=1km keep-shapes -o format=topojson precision=0.001 quantization=1e5 india-states.topo.json
    ```
    *(Note: mapshaper applied `quantization=1e5`, ignoring `precision=0.001` as quantization overrides precision.)*
  - Detailed layer (`india-states-detail.topo.json`, dynamically imported on `k >= 3` or state selection):
    ```bash
    npx --yes mapshaper dm_states_Admin2.shp -filter-fields ST_NM -simplify dp interval=0.3km keep-shapes -o format=topojson quantization=1e6 india-states-detail.topo.json
    ```
- **Note on Simplification:**
  - `india-states.topo.json` **was simplified** (Douglas-Peucker at `1km` interval with `keep-shapes` and `1e5` TopoJSON quantization) from the raw `17,142,832` B shapefile down to `130,479` B raw (`46,102` B gzipped) for lightweight first-load bundling.
  - `india-states-detail.topo.json` **was simplified** (Douglas-Peucker at `0.3km` interval with `keep-shapes` and `1e6` TopoJSON quantization) from the same shapefile commit down to `381,209` B raw (`143,085` B gzipped) and is lazy-loaded only when the user zooms (`k >= 3`) or selects a state. Both layers are intended for thematic data visualization only, not surveying or legal boundary determination.
