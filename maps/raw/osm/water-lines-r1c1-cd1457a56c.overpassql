[out:json][timeout:300];
(
  way["natural"="coastline"](37.536524,126.529725,37.639019,126.617692);
  way["waterway"~"^(river|stream|canal)$"](37.536524,126.529725,37.639019,126.617692);
);
out geom;
