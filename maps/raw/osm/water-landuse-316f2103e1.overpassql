[out:json][timeout:300];
(
  way["waterway"="riverbank"](37.362015,126.64487,37.497623,126.802448);
  relation["waterway"="riverbank"](37.362015,126.64487,37.497623,126.802448);
  way["landuse"~"^(reservoir|basin)$"](37.362015,126.64487,37.497623,126.802448);
  relation["landuse"~"^(reservoir|basin)$"](37.362015,126.64487,37.497623,126.802448);
);
out geom;
