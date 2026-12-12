[out:json][timeout:300];
(
  way["natural"="coastline"](37.331535,126.70566,37.43403,126.793627);
  way["waterway"~"^(river|stream|canal)$"](37.331535,126.70566,37.43403,126.793627);
);
out geom;
