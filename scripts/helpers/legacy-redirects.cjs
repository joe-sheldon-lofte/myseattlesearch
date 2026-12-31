const fs = require('node:fs');
const path = require('node:path');

// Build exact legacy routes only for published destinations. No catch-all redirects.
module.exports = function legacy(out) {
  const page = route => path.join(out, route, 'index.html');
  const exists = route => fs.existsSync(page(route));
  const read = route => exists(route) ? fs.readFileSync(page(route), 'utf8') : '';
  const children = route => fs.existsSync(path.join(out,route))
    ? fs.readdirSync(path.join(out,route)).filter(s => /^[a-z0-9-]+$/.test(s) && exists(route+s+'/')) : [];
  const rules = new Map();
  const file = path.join(out,'_redirects');
  const marker = '# Generated legacy routes';
  const original = fs.existsSync(file) ? fs.readFileSync(file,'utf8').split(marker)[0].trim() : '';
  const reserved = new Set(original.split(/\n/).map(s => s.trim().split(/\s/)[0]));
  function add(from,to,both=true) {
    const target = to.split(/[?#]/)[0];
    if (!(target.endsWith('/') ? exists(target) : fs.existsSync(path.join(out,target)))) return;
    const base = from.replace(/\/$/,'');
    if (exists(base+'/') || from === target) return;
    for(const source of both ? [base+'/',base] : [from]) {
      if (reserved.has(source)) continue;
      if (rules.has(source) && rules.get(source)!==to) throw Error('Ambiguous legacy URL '+source);
      rules.set(source,to);
    }
  }
  const extraSchoolPaths = new Set([
    "/region/schools/seattle-school-district-no-1/hamilton-international-middle-school",
    "/region/schools/northshore-school-district/woodinville-hs",
    "/region/schools/lake-washington-school-district/stella-schola",
    "/region/schools/bellevue-school-district/bellevue-digital-discovery",
    "/region/schools/snoqualmie-valley-school-district/edwin-r-opstad-elementary",
    "/region/schools/shoreline-school-district/melvin-g-syre-elementary",
    "/region/schools/seattle-school-district-no-1/loyal-heights-elementary-school",
    "/region/schools/northshore-school-district/bothell-high-school",
    "/region/schools/edmonds-school-district/mountlake-terrace-high-school",
    "/region/schools/renton-technical-college/renton-technical-high-school",
    "/region/schools/seattle-school-district-no-1/franklin-high-school",
    "/region/schools/everett-school-district/henry-m-jackson-high-school",
    "/region/schools/enumclaw-school-district/enumclaw-sr-high-school",
    "/region/schools/lake-washington-school-district/nikola-tesla-stem-high-school",
    "/region/schools/mukilteo-school-district/discovery-elementary",
    "/region/schools/arlington-school-district/weston-high-school",
    "/region/schools/seattle-school-district-no-1/sacajawea-elementary-school",
    "/region/schools/seattle-school-district-no-1/north-beach-elementary-school"
]);
  for(const district of children('/region/schools/')) {
    const root = '/region/schools/'+district+'/';
    add('/region/school/'+district+'/',root,false);
    for(const [,slug] of read(root).matchAll(/\bid="school-([a-z0-9-]+)"/g)){
      const source = root+slug;
      add(source+'/',root+'#school-'+slug,extraSchoolPaths.has(source));
    }
  }
  for(const city of children('/neighborhood/')){
    const root='/neighborhood/'+city+'/';
    const html=read(root);
    if(html.includes('id="news-events"')) add(root+'news-events/',root+'#news-events',false);
    if(html.includes('id="city-hall"')) add(root+'municipal/',root+'#city-hall',false);
    add('/data/editorials/'+city+'/',root+'data/index.txt');
    add('/communities/'+city+'/stats/',root+'data/index.txt',false);
    add(root+'data/',root);
  }
  for(const slug of children('/realestate/sales/')) add('/sales/'+slug+'/','/realestate/sales/'+slug+'/',false);
  const team='/realestate/joesteam/';
  for(const block of read(team).split('</article>')){
    const name=block.match(/profile for ([^"]+)"/i)?.[1];
    const href=block.match(/href="(\/realestate\/joesteam\/\d+\/)"/)?.[1];
    if(name && href) add('/team/'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-')+'/',href);
  }
  // Fall back to the directory only while a former slug has no individual page.
  for(const slug of ['philip-nelson','sheryl-frisbee','chante-dysart-lee']){
    if(!rules.has('/team/'+slug+'/')) add('/team/'+slug+'/',team);
  }
  const pros='/realestate/preferredprofessionals/';
  // Old professional slugs used name-category. Require an exact rotation.
  const oldPros=[
    "spartan-plumbing-sewer-inspector",
    "katie-fairhaven-finders-senior-home-placement",
    "ryan-brett-chronicle-inspections-home-inspector",
    "seattle-swank-staging",
    "resilience-exterior-cleaning-exterior-cleaning",
    "barcelo-construction-leo-de-guzman-general-contractor",
    "sewer-friendly-sewer-inspector",
    "precision-analytics-water-quality-testing",
    "ken-harper-nw-certified-home-inspections-home-inspector",
    "para-home-services-handyperson-home-maintenance",
    "carly-ozuna-rocket-mortgage-mortgage",
    "julie-barber-avenue-one-residential-rental-property-management",
    "danny-baker-inspections-west-home-inspector",
    "pangeo-inc-geotechnical-engineering",
    "action-jackson-plumbing",
    "seattle-heating-and-cooling-hvac",
    "katie-fairhaven-finders-estate-sales",
    "samantha-boit-samantha-s-staging-staging",
    "lot-launcher-feasibility-study",
    "revive-project-pros-pavel-rombakh-general-contractor",
    "cool-cat-fence-company-fences",
    "elite-roofing-roofing",
    "wise-choice-movers-movers",
    "james-hale-skyway-security-insurance-insurance",
    "renatta-s-cleaning-service-home-cleaning",
    "jordan-baker-baker-home-inspections-home-inspector"
];
  const live=new Set(children(pros));
  for(const old of oldPros) {
    const parts=old.split('-');
    const matches=parts.map((_,i)=>parts.slice(i).concat(parts.slice(0,i)).join('-')).filter(x=>live.has(x));
    if(matches.length===1) add('/professionals/'+old+'/',pros+matches[0]+'/');
  }
  const resources='/realestate/resources/';
  const hazards=resources+'healthhazards/';
  for(const [old,slug] of Object.entries({
    'airport-noise-flight-paths':'airports','radon-gas':'radon-gas','water-quality-beaches':'beaches-water-quality',
    'heating-oil-tanks':'heating-oil','wa-safety-code-requirements':'wa-safety-codes'
  })) add('/resources/health-hazards/'+old+'/',hazards+slug+'/');
  const routes={
    '/neighborhood/':'/#neighborhoods', '/data/editorials/':'/#neighborhoods',
    '/sales/':'/realestate/sales/', '/blog/':'/cms/notebook/',
    '/sports/pro/':'/sports/', '/sports/minor/':'/sports/',
    '/home/':'/', '/team/':team, '/professionals/':pros, '/sellers/':'/realestate/sellers/',
    '/resources/':resources, '/resources/sewer-capacity/':resources+'kcsewercapacitycharge/',
    '/resources/rocket-credit-upgrade/':resources+'rocketcreditupgrade/',
    '/resources/wa-title-and-ownership-guide/':resources+'titleanddeeds/',
    '/realestate/resources/healthhazards/':resources+'healthhazardradar/',
    '/thirdpartyprograms/':resources+'thirdpartyprograms/', '/downpayment/':resources+'dpafinder/',
    '/buynowvslater/':'/realestate/calculators/buynowvslater/', '/movedna/':'/realestate/quizzes/movedna/',
    '/quizzes/':'/realestate/quizzes/all/', '/events/':'/region/events/', '/notebook/':'/cms/notebook/',
    '/cities-and-neighborhoods-content/mukilteo/':'/neighborhood/mukilteo/',
    '/news/':'/region/news/', '/news/seattle/':'/region/news/?city=seattle',
    '/news/business/':'/region/news/?topic=business', '/news/real-estate/':'/region/news/?topic=real-estate'
  };
  for(const region of ['north-sound','snohomish-county','south-king','eastside']) routes['/news/'+region+'/']='/region/news/';
  for(const [from,to] of Object.entries(routes)) add(from,to);
  const lines=[...rules].sort().map(([src,dst])=>src+' '+dst+' 301');
  if(lines.length+reserved.size>2000) throw Error('Cloudflare static redirect limit exceeded');
  fs.writeFileSync(file,(original?original+'\n':'')+marker+'\n'+lines.join('\n')+'\n');
  console.log('Legacy redirects:',lines.length);
};
