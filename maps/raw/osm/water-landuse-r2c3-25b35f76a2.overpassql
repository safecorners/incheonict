[out:json][timeout:300];
(
  way["waterway"="riverbank"](37.43403,126.70566,37.536524,126.793627);
  relation["waterway"="riverbank"](37.43403,126.70566,37.536524,126.793627);
  way["landuse"~"^(reservoir|basin)$"](37.43403,126.70566,37.536524,126.793627);
  relation["landuse"~"^(reservoir|basin)$"](37.43403,126.70566,37.536524,126.793627);
);
out geom;
