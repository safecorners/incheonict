[out:json][timeout:300];
(
  way["natural"="coastline"](37.362015,126.64487,37.497623,126.802448);
  way["waterway"~"^(river|stream|canal)$"](37.362015,126.64487,37.497623,126.802448);
);
out geom;
