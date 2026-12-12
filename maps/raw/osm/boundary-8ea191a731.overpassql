[out:json][timeout:180];
area["boundary"="administrative"]["admin_level"="4"]["name"="인천광역시"]->.inc;
(
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="제물포구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="미추홀구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="연수구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="남동구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="부평구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="계양구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="서해구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="검단구"];
  rel(area.inc)["boundary"="administrative"]["admin_level"="6"]["name"="영종구"];
);
out geom;
