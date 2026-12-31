// Both the guide and the plain-text dossier use this exact snapshot.
const key = s => String(s || "").trim().toLowerCase();
const number = v => v == null || String(v).trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const dollars = v => "$" + Math.round(v).toLocaleString("en-US");
const small = n => n != null && n > 0 && n < 5;
const display = (v, format, flag) => v == null ? "—" : format(v) + (flag ? "*" : "");
const month = date => new Date(date + "T00:00:00Z").toLocaleDateString("en-US",
  { month: "short", year: "numeric", timeZone: "UTC" });

module.exports = function compareCities(city, choices, pages, info, redfin, drives, scores) {
  const priorities = choices?.[city];
  if (!Array.isArray(priorities)) return null;
  const guides = new Map(pages.filter(p => /^\/neighborhood\/[^/]+\/$/.test(p.url)
    && p.data.city?.City && !p.data.noindex).map(p => [key(p.data.city.City), p]));
  const selected = new Set([key(city)]);
  for (const name of priorities.slice(0, 5)) {
    if (guides.has(key(name))) selected.add(key(name));
    if (selected.size === 3) break;
  }
  if (!guides.has(key(city)) || selected.size < 2) return null;
  const cities = [...selected].map(k => ({ name: guides.get(k).data.city.City, url: guides.get(k).url }));
  const feeds = Object.values(info?.feeds || {});
  // Choose one month per source. Never backfill a missing city with a different month.
  const period = feeds.filter(f => f.meta?.metric === "Median Sale Price")
    .map(f => f.data?.at(-1)?.Date).filter(d => d && Number.isFinite(Date.parse(d)))
    .sort((a,b) => Date.parse(b) - Date.parse(a))[0];
  const latest = (redfin || []).filter(r => r.period_end && r.period_begin)
    .sort((a,b) => b.period_end.localeCompare(a.period_end))[0];
  const range = latest ? month(latest.period_begin) + " – " + month(latest.period_end) : "";
  const columns = cities.map(({name}) => {
    const field = name === "Beaux Arts Village" ? "Beaux Arts" : name;
    function metric(label) {
      const feed = feeds.find(f => f.meta?.metric === label &&
        (f.meta.geographies?.includes(name) || f.meta.geographies?.includes(field)));
      return period ? number(feed?.data?.find(r => r.Date === period)?.[field]) : null;
    }
    const sales = metric("Closed Sales");
    const rf = latest && redfin.find(r => r.city === name && r.period_begin === latest.period_begin && r.period_end === latest.period_end);
    const drive = drives?.find(r => r.City === name);
    const score = scores?.[name];
    return [
      display(sales === 0 ? null : metric("Median Sale Price"), dollars, small(sales)),
      display(sales, String, small(sales)),
      display(sales === 0 ? null : metric("Average Days on Market"), Math.round, small(sales)),
      display(metric("Months Supply Closed"), n => n.toFixed(1)),
      display(number(rf?.homes_sold) === 0 ? null : number(rf?.price_per_sqft), dollars, small(number(rf?.homes_sold))),
      display(number(drive?.slu_drive_offpeak_min), n => n + " min"),
      display(number(drive?.bellevue_drive_offpeak_min), n => n + " min"),
      display(number(score?.walkscore), Math.round),
      display(number(score?.transit?.score), Math.round)
    ];
  });
  const labels = ["Median sale price", "Closed sales", "Average days on market", "Months of inventory",
    "Price per sq ft", "Drive to South Lake Union, Seattle", "Drive to downtown Bellevue", "Walk Score", "Transit Score"];
  const groups = [
    [0,4,"NWMLS · " + (period || "Period unavailable")],
    [4,5,"Redfin · " + (range || "Period unavailable")],
    [5,7,"Off-peak driving times"],
    [7,9,"Walk Score · Out of 100"]
  ].map(([start,end,label]) => ({label, rows: labels.slice(start,end).map((name,i) =>
    ({name, values: columns.map(c => c[start+i])}))}));
  return {cities, groups, sampled: columns.flat().some(v => String(v).endsWith("*")),
    missing: columns.flat().includes("—")};
};
