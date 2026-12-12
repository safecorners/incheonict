[out:json][timeout:300];
(
  way["waterway"="riverbank"](37.331535,126.529725,37.43403,126.617692);
  relation["waterway"="riverbank"](37.331535,126.529725,37.43403,126.617692);
  way["landuse"~"^(reservoir|basin)$"](37.331535,126.529725,37.43403,126.617692);
  relation["landuse"~"^(reservoir|basin)$"](37.331535,126.529725,37.43403,126.617692);
);
out geom;
