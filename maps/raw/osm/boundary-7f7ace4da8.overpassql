[out:json][timeout:180];
area["boundary"="administrative"]["admin_level"="4"]["name"="인천광역시"]->.inc;
rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="남동구"];
out geom;
