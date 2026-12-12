[out:json][timeout:300];
(
  way["waterway"="riverbank"](37.331535,126.617692,37.43403,126.70566);
  relation["waterway"="riverbank"](37.331535,126.617692,37.43403,126.70566);
  way["landuse"~"^(reservoir|basin)$"](37.331535,126.617692,37.43403,126.70566);
  relation["landuse"~"^(reservoir|basin)$"](37.331535,126.617692,37.43403,126.70566);
);
out geom;
