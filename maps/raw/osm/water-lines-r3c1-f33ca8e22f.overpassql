[out:json][timeout:300];
(
  way["natural"="coastline"](37.331535,126.529725,37.43403,126.617692);
  way["waterway"~"^(river|stream|canal)$"](37.331535,126.529725,37.43403,126.617692);
);
out geom;
