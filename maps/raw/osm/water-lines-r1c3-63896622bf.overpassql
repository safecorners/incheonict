[out:json][timeout:300];
(
  way["natural"="coastline"](37.536524,126.70566,37.639019,126.793627);
  way["waterway"~"^(river|stream|canal)$"](37.536524,126.70566,37.639019,126.793627);
);
out geom;
