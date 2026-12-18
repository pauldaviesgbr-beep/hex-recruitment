// THE HOST STAFFING RECONCILE OF 18 DECEMBER 2026.
//
// The 5 Nov 2026 reconcile said Host would be reconciled every Tuesday with the
// Goldenkeys import. That was never built: the 5 Nov script ran once by hand
// and nothing ran after it. By 18 Dec all 25 live Host adverts were offline on
// Caterer ("This listing went offline", HTTP 410; a control advert from another
// company read 200), and 22 real applications had been made to them since 1 Dec.
//
// Host's live roles were counted four ways on 18 Dec 2026 and all agree on 12:
// main account 614335 = 10 ("10 Host Staffing jobs", Page 1 of 1, read in a
// real browser), agency account 1374941 = 2 (Page 1 of 1), and all 3 pages of
// Caterer's "host-staffing" search = 12, none outside those two accounts. The
// "15 Jobs" / "7 Jobs" in each advert's footer is NOT a live count: the agency
// footer's own link opens a page listing 2.
//
//     23 archives   live on the board, offline on Caterer (archive_reason gone_at_source)
//     10 inserts    live on Caterer, not on the board (HS-076 … HS-085)
//      2 updates    HS-057 (re-posted, body identical) and HS-023 (ongoing agency
//                   pastry role, text refreshed) get their new Caterer link
//
// Per-advert decisions follow docs/host-refresh-note.md (salary cases A/B/C,
// area = county, postcode district only, right to work only where the advert's
// own Licence/Certifications section states it, agency roles not pinned).
// The archive and keep ids were READ from the database by job_reference when
// this file was generated, not typed.
//
// IT REFUSES TO GUESS WHETHER TO WRITE: --dry-run or --apply, or it exits 2.
// EVERY ARCHIVE AND UPDATE IS KEYED ON AN EXPLICIT UUID **AND** company =
// 'Host Staffing' AND status = 'active'.
//
//   npx tsx scripts/host-reconcile-2026-12-18.ts --dry-run
//   npx tsx scripts/host-reconcile-2026-12-18.ts --apply

import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { RIGHT_TO_WORK_VALUE } from '../lib/rightToWork'

const args = new Set(process.argv.slice(2))
const DRY = args.has('--dry-run')
const APPLY = args.has('--apply')
if (DRY === APPLY) {
  console.error('Pass exactly one of --dry-run or --apply. There is no default: this writes 35 rows of a real employer.')
  process.exit(2)
}

const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)
    .filter(l => l && !l.startsWith('#') && l.includes('='))
    .map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] })
)
const supa = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } })

const EMPLOYER_ID = '53d6d318-9c2e-43f1-a5a0-5178bf9a3b18'
const COMPANY = 'Host Staffing'
const BANNERS = 'https://aaljufxcniacfggqiuls.supabase.co/storage/v1/object/public/job-banners/host-staffing/'
const LOGO = BANNERS + 'logo-icon.png'

type Insert = {
  ref: string; catererId: string; sourceUrl: string; catererTitle: string; salaryCase: string
  title: string; description: string; fullDescription: string
  location: string; area: string; areaCounty: string; areaRegion: string; postcode: string | null; city: string
  salaryMin: number; salaryMax: number; salaryType: 'annual' | 'hourly'
  employmentType: string[]; rtw: boolean; banner: string
}
type Keep = { ref: string; id: string; title: string; why: string; sourceUrl: string; set: Record<string, unknown> }
type Archive = { ref: string; id: string; title: string }

const DATA: { inserts: Insert[]; keep: Keep[]; archive: Archive[] } = {
  "inserts": [
    {
      "ref": "HS-076",
      "catererId": "108477379",
      "sourceUrl": "https://www.caterer.com/job/executive-development-chef-cpu-delivered-in-london-75-000-80-000-tra/host-staffing-job108477379",
      "catererTitle": "Executive Development Chef - CPU & Delivered. London up to £80,000",
      "fullDescription": "Executive Development Chef - CPU & Delivered In | London | £75,000-£80,000 + Travel + Bonus\n\nWe're working with a leading premium workplace dining business that is undergoing an exciting period of growth and transformation. With a strong existing customer base and ambitious plans for the future, they are now seeking an exceptional Executive Development Chef to lead culinary development across their Central Production Unit (CPU) and Delivered In operation, supporting a business producing approximately 3,000 meals daily.\n\nThis is a senior culinary leadership opportunity for someone who can combine creativity, operational expertise and commercial awareness to deliver an outstanding food offer across a diverse London portfolio.\n\nAs Executive Development Chef, you will:\n\n• Lead and develop the culinary teams, ensuring consistency, quality and excellence across the CPU and Delivered In operation.\n• Drive menu innovation, seasonal development and regular tastings, keeping the food offer fresh, creative and aligned with the company's food ethos.\n• Develop new concepts, pop-up menus and deli offers, incorporating emerging food trends and customer preferences.\n• Support new business growth by partnering with senior stakeholders on client pitches, presentations and tastings.\n• Build strong client relationships, acting as an ambassador for the culinary operation.\n• Write, cost and specify menus and recipes, ensuring accurate financials, yields and target GP margins.\n• Work closely with marketing and development teams on food concepts, campaigns and brand positioning.\n• Lead chef training, mentoring and development, supporting progression and maintaining consistently high standards.\n• Support new contract mobilisations and the ongoing retention and development of existing clients.\n\nWe are seeking an Executive Development Chef with:\n\n• Essential: Proven senior-level experience working within a Central Production Unit (CPU). This is a non-negotiable requirement.\n• A background in B&I catering, workplace dining, contract catering or large-scale event catering.\n• Experience in fine dining, luxury hotels or quality restaurants, bringing creativity and precision to workplace dining.\n• Strong experience of high-volume food production and delivered-in or concept-led catering models.\n• Extensive knowledge of menu development, recipe specification, food costing and commercial GP management.\n• Excellent leadership skills, with the ability to inspire, develop and manage culinary teams.\n• The commercial awareness to balance innovation, quality and profitability.\n\nWhat's on Offer\n\n• Salary: £75,000-£80,000 depending on experience.\n• Travel allowance.\n• Bonus opportunity.\n• Monday-Friday working pattern, with occasional weekend flexibility required.\n• Parking available.\n• London-wide role, with the Central Production Unit based in Wimbledon. The successful candidate will work across the London portfolio rather than being permanently based at the CPU.\n• The opportunity to make a significant impact within an ambitious and growing business.\n\nInterested?\n\nIf you have the senior-level CPU experience required and are looking for your next senior culinary leadership opportunity, we'd love to hear from you.\n\nPlease apply with your CV for a confidential discussion.",
      "title": "Executive Development Chef – CPU & Delivered-In, London",
      "description": "Executive Development Chef leading culinary development across a premium workplace dining business’s Central Production Unit and Delivered-In operation, London-wide, Monday to Friday. £75,000–£80,000 depending on experience, plus travel allowance and bonus.",
      "salaryCase": "B — base range £75,000–£80,000 DOE; travel and bonus not quantified, so stated in text only",
      "location": "London",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": null,
      "city": "London",
      "salaryMin": 75000,
      "salaryMax": 80000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "chef-plating.jpg"
    },
    {
      "ref": "HS-077",
      "catererId": "108464525",
      "sourceUrl": "https://www.caterer.com/job/chef-consultant-resourcer-ote-45-000/host-staffing-job108464525",
      "catererTitle": "Chef Consultant / Resourcer - OTE £45,000",
      "fullDescription": "Recruiting: A Chef Resourcer who knows how to find great chefs – realistic OTE £45,000\n\nWe recruit chefs. Lots of them. From junior and production chefs through to Sous Chefs, Head Chefs and Executive Chefs, for some of London's most recognised hotels, restaurants, event caterers and contract catering businesses.\n\nOur Permanent Division is growing, and we're looking for someone who can help us find the people who make these kitchens tick.\n\nThis isn't a traditional administration job. It's a chance to get right into the heart of hospitality recruitment, learning how to identify great candidates, build a network of chefs and support the team in making successful placements.\n\nHere's what makes this opportunity interesting: you'll be working alongside experienced hospitality recruiters, using a combination of market research, candidate sourcing, networking and some pretty good recruitment technology to uncover talent that our clients won't necessarily find themselves.\n\nThe role: Chef Resourcer / Recruitment Administrator\n\nThe company: Host Staffing – an established London hospitality recruitment agency with an impressive client list and a growing Permanent Division.\n\nThe market: London hospitality, events and contract catering.\n\nThe earnings: Realistic OTE £45,000.\n\nWhat you'll do:\n\n• Research the London hospitality market and identify talented chefs at all levels.\n• Proactively source candidates through job boards, LinkedIn, databases and other channels.\n• Build and maintain a strong network of chefs and hospitality professionals.\n• Contact candidates, introduce opportunities and establish relationships.\n• Manage candidate records, CVs and recruitment administration.\n• Support consultants with candidate searches, interviews and client submissions.\n• Help develop our chef database and ensure we're consistently ahead of the market.\n\nWho wins here:\n\n• Someone with a genuine interest in hospitality, ideally with some kitchen or hospitality experience.\n• Naturally organised, methodical and comfortable managing several tasks at once.\n• Confident speaking to people on the telephone and building relationships.\n• Good written communication and computer skills.\n• Proactive, curious and someone who enjoys finding things other people might miss.\n• Ambitious, commercially minded and keen to develop a career in recruitment.\n\nPrevious recruitment experience would be useful, but it's not essential. The right attitude, personality and work ethic matter far more.\n\nWhat you'll get:\n\n• A competitive basic salary and realistic OTE of £45,000.\n• A supportive team with plenty of recruitment experience.\n• The opportunity to learn the recruitment business from the ground up.\n• Enhanced private medical cover.\n• Laptop and company phone.\n• Flexible working.\n• Generous holiday plus bank holidays.\n• Team days out, meals, trips away and socials.\n\nYou'll be based in our beautiful central London office, working with a team that knows hospitality inside out, a fantastic client list and the systems and technology to help you do your job properly.\n\nThe opportunity: This is a chance to become a key part of our chef recruitment operation, develop valuable market knowledge and potentially progress into a full recruitment consultant role as the business grows.\n\nIf you know your way around a professional kitchen, enjoy talking to people and fancy a career beyond the pass, we'd love to hear from you.",
      "title": "Chef Resourcer – Hospitality Recruitment, Clerkenwell",
      "description": "Chef Resourcer joining Host Staffing’s Permanent Division in Clerkenwell, sourcing chefs at every level for London hotels, restaurants and caterers. Realistic OTE £45,000; the basic salary is not stated.",
      "salaryCase": "A — OTE £45,000, no base stated; stored at both ends and called OTE in the text",
      "location": "Clerkenwell",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": "EC1",
      "city": "London",
      "salaryMin": 45000,
      "salaryMax": 45000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "kitchen-pass.jpg"
    },
    {
      "ref": "HS-078",
      "catererId": "108441919",
      "sourceUrl": "https://www.caterer.com/job/chef-de-partie-monday-to-friday-700am-330pm/host-staffing-job108441919",
      "catererTitle": "Chef de Partie - Monday to Friday - 700am-330pm",
      "fullDescription": "An established contract catering company based in Central London is looking for an experienced Chef de Partie to join its talented kitchen team.\n\nYou will be working in a busy, high-quality corporate kitchen, producing fresh, seasonal dishes inspired by Ottolenghi-style cuisine, using the finest quality ingredients and produce.\n\nWorking as part of an established team of eight chefs, you will be catering for approximately 200–300 covers per day, ensuring consistently high standards of food preparation, presentation and service.\n\nWhat's on Offer\n\n• Salary: £36,000 per annum.\n• Location: Central London – Strand.\n• Hours: 40 hours per week, Monday to Friday.\n• Working hours: 7:00am–3:30pm.\n• Overtime: Paid at time and a half (£25.95 per hour) after 40 hours.\n• Additional overtime opportunities available at the site, with the option to pick up shifts at other locations.\n\nThe Role\n\n• Working across all sections of the kitchen.\n• Preparing and producing high-quality dishes using fresh, seasonal ingredients.\n• Working collaboratively as part of an established team of eight chefs.\n• Catering for approximately 200–300 covers per day.\n• Maintaining excellent food hygiene, health and safety standards.\n• Ensuring consistency and quality across all dishes.\n\nThis is a fantastic opportunity for an ambitious Chef de Partie looking for a stable, Monday-to-Friday role with excellent daytime hours, a competitive salary and the opportunity to work with high-quality ingredients in a professional corporate kitchen.",
      "title": "Chef de Partie – Contract Catering, Strand, Mon–Fri Days",
      "description": "Chef de Partie for a contract caterer on the Strand, cooking fresh, Ottolenghi-style food for 200–300 covers a day. Monday to Friday, 7am–3:30pm, 40 hours. £36,000; overtime at time and a half.",
      "salaryCase": "C — £36,000 on a 40-hour week; overtime rate in the text",
      "location": "Strand",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": null,
      "city": "London",
      "salaryMin": 36000,
      "salaryMax": 36000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "two-chefs-prep.jpg"
    },
    {
      "ref": "HS-079",
      "catererId": "108441734",
      "sourceUrl": "https://www.caterer.com/job/sushi-chef-japanese-cuisine-2-aa-rosette-3-5-days-off-per-week/host-staffing-job108441734",
      "catererTitle": "Sushi Chef - Japanese cuisine - 2 AA Rosette - 3.5 Days off per week",
      "fullDescription": "Sushi Chef De Partie wanted for this well-established 2 AA Rosette, Japanese restaurant based in Central London. You will be working closely with the Head Chef who is from a Michelin background.\n\nThis restaurant is known for their unique selection of sushi and sashimi, made with their own distinctive style. Each piece is a testament to their commitment to sustainability, featuring only the freshest seafood directly sourced from trusted fisherman and day boats.\n\n• Sushi Chef De Partie\n• Japanese cuisine\n• 2 AA Rosette\n• Central London\n• £45,000 per annum\n• 3.5 days on and 3.5 days off per week\n• Fine dining\n• Structured development plan\n• Immediate start available for the right candidate\n\nYou will be given the opportunity for you to add your own dishes to the menu and there is a structured development plan in place for junior chefs.",
      "title": "Sushi Chef de Partie – Japanese, 2 AA Rosette, 3.5 Days Off",
      "description": "Sushi Chef de Partie at a 2 AA Rosette Japanese restaurant in London, working with a Head Chef from a Michelin background. 3.5 days on, 3.5 days off. £45,000.",
      "salaryCase": "single figure £45,000",
      "location": "South West London",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": "SW3",
      "city": "London",
      "salaryMin": 45000,
      "salaryMax": 45000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "chef-portrait.jpg"
    },
    {
      "ref": "HS-080",
      "catererId": "108440849",
      "sourceUrl": "https://www.caterer.com/job/chef-de-partie-rosette/host-staffing-job108440849",
      "catererTitle": "Chef de Partie - Rosette",
      "fullDescription": "Chef de Partie - £34,500-£36,000 DOE + Tronc\n\nWiltshire | £34,500-£36,000 DOE + £500-£800 per month Tronc\n\n4-day working week | 3 days off\n\n• An exciting opportunity for an ambitious Chef de Partie\n• An established and highly regarded country pub and hospitality business in Wiltshire, which forms part of a local estate, is looking for an experienced and enthusiastic Chef de Partie to join its kitchen team.\n• The business has a genuine focus on provenance, seasonality and quality produce.\n• Being part of the estate provides the kitchen with access to an excellent range of ingredients, including estate-reared pork and lamb, locally sourced venison and plenty of seasonal game.\n• The estate also has its own market garden, supplying seasonal produce to the kitchen and allowing the chefs to work closely with ingredients at their best throughout the year.\n• The kitchen is currently working towards 3 AA Rosette level, with a strong focus on fresh, seasonal produce, quality ingredients and refined cooking.\n• There is also an exciting development ahead, with the business planning to open a second restaurant next year, offering a dedicated tasting menu.\n• The long-term ambition is to develop this into a destination restaurant with Michelin Star aspirations.\n• This is an excellent opportunity for a Chef de Partie who wants to develop their skills and be part of a growing operation with genuine culinary ambitions.\n\nThe Role\n\n• As Chef de Partie, you'll work as part of a close-knit kitchen team, taking responsibility for your section and helping to deliver consistently high standards across the food offering.\n• You'll be working with fresh, seasonal and estate-sourced produce, including game, venison, pork, lamb and market-garden vegetables, giving you the opportunity to develop a broad range of skills and work with ingredients that change throughout the seasons.\n• You'll need to be confident working with fresh ingredients, maintaining high standards of preparation and presentation, and be comfortable working in a busy, quality-driven kitchen.\n\nWe're looking for someone who is:\n\n• An experienced Chef de Partie with a minimum of 1/2 AA Rosette-level kitchen experience\n• Experienced working with fresh food and quality ingredients\n• Passionate about seasonal cooking and provenance\n• Ideally interested in or experienced with game and estate produce\n• Confident running their own section\n• Organised, reliable and able to work well under pressure\n• A strong team player with a positive attitude\n• Ambitious and interested in progressing within a quality kitchen\n• Keen to be part of a business working towards 3 AA Rosette standards and beyond\n\nWhy Join?\n\n• This is more than simply a Chef de Partie position.\n• Working within an estate environment, you'll have the opportunity to work with genuinely seasonal produce and excellent provenance, including estate-reared animals, venison, game and vegetables from the market garden.\n• With the business continuing to invest in its food offering and a new tasting-menu restaurant planned for next year, there is genuine opportunity to develop alongside the business.\n• The successful candidate will have the opportunity to gain experience in a kitchen increasingly focused on refined, seasonal cooking, with ambitions to progress towards Michelin recognition.\n\nWhat's on Offer\n\n• £34,500-£36,000 salary, depending on experience\n• £500-£800 per month in tronc, on top of salary\n• 4-day working week\n• 3 days off every week, normally two consecutive days plus one additional day\n• Early finish on Sundays, usually around 5pm\n• Meals provided while on shift\n• 25% staff discount\n• 50% discount on hotel room rates\n• Opportunity to work with estate-reared pork, lamb and venison\n• Excellent exposure to seasonal game\n• Access to produce from an estate market garden\n• Opportunity to develop within a business working towards 3 AA Rosette level\n• Opportunity to be involved in the development of a new tasting-menu restaurant\n• Genuine long-term career development for an ambitious chef\n\nWorking Pattern\n\n• The normal working pattern is 4 days per week, approximately 9am-10pm, with three days off each week.\n• This is typically structured as two consecutive days off plus one additional day.\n• Sunday is an earlier finish, with the kitchen team usually finishing at around 5pm.\n\nImportant\n\n• No staff accommodation is available, so candidates must have their own reliable transport and be able to commute to and from the property.\n• If you're an experienced Chef de Partie with a strong fresh-food background and you're looking for a role where you can develop, learn and progress alongside an ambitious kitchen, we'd love to hear from you.\n\nApply now with your CV to be considered.",
      "title": "Chef de Partie – Estate Country Pub, Working Towards 3 AA Rosettes",
      "description": "Chef de Partie at an estate country pub near Salisbury, cooking estate-reared meat, game and market-garden produce. 4-day week, 3 days off. £34,500–£36,000 depending on experience, plus £500–£800 a month in tronc. Own transport needed.",
      "salaryCase": "B — base range £34,500–£36,000; tronc is a range (£500–£800/month) with no total of theirs, so it goes in the text",
      "location": "West Gomeldon",
      "area": "Wiltshire",
      "areaCounty": "wiltshire",
      "areaRegion": "south-west",
      "postcode": "SP4",
      "city": "Salisbury",
      "salaryMin": 34500,
      "salaryMax": 36000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "country-pub-dining.jpg"
    },
    {
      "ref": "HS-081",
      "catererId": "108327300",
      "sourceUrl": "https://www.caterer.com/job/head-chef-52k-ote/host-staffing-job108327300",
      "catererTitle": "Head Chef 52K OTE",
      "fullDescription": "Head Chef\n\nPremium Country Gastro Pub with Boutique Accommodation\n\nPackage: Circa £45,000 basic salary + £3,000-£5,000 tronc + £500 quarterly KPI bonus\n\n• We're looking for a genuine foodie.\n• A chef who lives and breathes great food, loves working with exceptional ingredients and takes real pride in producing honest, beautifully cooked British dishes.\n• This is an exciting opportunity for an ambitious Head Chef to take the reins of an established kitchen team within a highly regarded premium country gastro pub with boutique accommodation.\n• The focus is firmly on the best of British, with a real emphasis on fresh, seasonal and locally sourced ingredients.\n• We're looking for someone who loves cooking from scratch, creating fresh and exciting menus that can evolve daily depending on seasonal availability and the ingredients at their disposal.\n• Someone with creativity, passion and the confidence to let the produce do the talking.\n\nThe Food & The Opportunity\n\n• The kitchen operates across breakfast, lunch and dinner, alongside an all-day bar snacks offering.\n• You'll have the opportunity to put your own stamp on the food, develop relationships with local suppliers and create menus that showcase quality British ingredients.\n• This isn't about following a rigid menu.\n• It's about cooking great food, responding to the seasons and delivering consistently high standards.\n\nTypical service times:\n\n• Breakfast: 08:00-10:00\n• Lunch: 12:00-15:00\n• Dinner: 18:00-21:00\n• Bar snacks: Available throughout the day\n• Daily covers typically range from 70-80 during the winter, increasing to 80-100 throughout the summer, with additional kitchen support during peak services.\n\nThe Kitchen Brigade\n\nYou'll be joining an established kitchen team consisting of:\n\n• Sous Chef\n• Junior Sous Chef\n• Breakfast Chef\n• Part Time Pastry Chef (Group role)\n• Senior Chef de Partie\n• 2 x Chef de Parties\n• Demi Chef de Partie\n• Commis Chef\n• 4 x Kitchen Porters\n• The kitchen generally operates with three chefs per shift, increasing staffing levels during busier services.\n• You'll be responsible for leading, developing and nurturing this brigade, creating a positive kitchen culture where people are motivated, supported and encouraged to develop their careers.\n\nThe Ideal Candidate\n\nWe're looking for someone who:\n\n• Is a genuine foodie with a passion for British food and seasonal cooking.\n• Loves creating fresh, scratch-made menus that can change daily.\n• Has a real appreciation for quality local ingredients and seasonality.\n• Is creative, enthusiastic and takes pride in their food.\n• Is an inspirational kitchen leader who can mentor and develop a brigade.\n• Has a good understanding of kitchen management, GP, stock control and labour.\n• Is hands-on, organised and leads by example.\n• Ideally, you'll have experience within a premium gastro pub, boutique hotel or a similar quality-led food operation, preferably somewhere combining restaurant dining with accommodation.\n\nWe are particularly interested in ambitious Sous Chefs looking to make their first move into a Head Chef position.\n\nIf you have the food knowledge, creativity and leadership potential to take that next step, we'd love to hear from you.\n\nThe Package & Working Hours\n\n• Basic salary: Circa £45,000 DOE.\n• Tronc: Additional £3,000-£5,000 per annum.\n• KPI bonus: £500 per quarter.\n• Working week: 45 hours.\n\nThe working pattern consists of:\n\n• 3 x single shifts (09:00-15:00 or 15:00-23:00).\n• 2 x double shifts (09:00-23:00), with an afternoon break.\n\nInterested?\n\n• If you're a passionate chef who wants to cook creatively, work with fantastic British produce, develop a talented team and take the next step in your career, we'd love to hear from you.\n\nApply today for a confidential conversation and further information.",
      "title": "Head Chef – Premium Country Gastro Pub with Rooms",
      "description": "Head Chef at a premium country gastro pub with boutique accommodation near Salisbury, cooking seasonal British food from scratch. Circa £45,000 basic plus £3,000–£5,000 tronc and a £500 quarterly bonus; £52,000 OTE.",
      "salaryCase": "base £45,000 (circa) to the advert’s own OTE £52,000",
      "location": "Underhill",
      "area": "Wiltshire",
      "areaCounty": "wiltshire",
      "areaRegion": "south-west",
      "postcode": "SP3",
      "city": "Salisbury",
      "salaryMin": 45000,
      "salaryMax": 52000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "country-pub-fireside.jpg"
    },
    {
      "ref": "HS-082",
      "catererId": "108316949",
      "sourceUrl": "https://www.caterer.com/job/senior-head-chef-retail-staff-dining-monday-friday-salary-58-000-londo/host-staffing-job108316949",
      "catererTitle": "Senior Head Chef - Retail & Staff Dining. Monday-Friday £58,000",
      "fullDescription": "Senior Head Chef – Retail & Staff Dining. Monday–Friday. Salary: £58,000. London\n\nAn opportunity for an experienced Senior Head Chef to take responsibility for a busy, high-profile corporate retail catering operation within a major London media and publishing organisation.\n\nThe business has a substantial on-site workforce, with approximately 1,800 people on site on an average day and capacity for up to 2,000. The food operation is varied, fresh-food focused and offers several different dining options throughout the day.\n\nThe Operation\n\nThe retail catering operation includes three main food counters, a small salad bar and a range of grab-and-go options.\n\nThe offering includes:\n\n• Three daily food counters serving breakfast, lunch and dinner.\n• A street-food style counter serving up to 300 people.\n• Freshly prepared sushi, salads and grab-and-go pots.\n• Soups, jacket potatoes and a selection of hot fillings.\n• A rotating hot sandwich offer from the internal Café.\n• Fish and chips Fridays and other themed daily specials.\n• A weekend grab-and-go offer featuring boxed meals, sandwiches, salads and confectionery.\n\nEverything is prepared fresh in-house, with an emphasis on tasty, well-executed food, combining familiar home comforts with creativity and innovation.\n\nThere are also opportunities to collaborate with the organisation's publishing division, including developing dishes inspired by cookery books and working alongside authors and chefs.\n\nThe Role\n\nReporting into the wider catering management structure, the Senior Head Chef will take ownership of the day-to-day kitchen operation, leading an established team of eight chefs, including the Hospitality Head Chef.\n\nResponsibilities will include:\n\n• Leading, motivating and developing a stable, hardworking kitchen team.\n• Maintaining consistently high standards of food quality, presentation and service.\n• Overseeing menu planning, food development and daily specials.\n• Managing production across multiple counters and service periods.\n• Ensuring effective preparation, stock control, ordering and cost management.\n• Maintaining excellent food safety and health and safety standards.\n• Remaining hands-on and leading from the front during busy services.\n• Providing flexibility and support to the hospitality operation when required, including occasional additional hours.\n\nThe operation runs predominantly Monday to Friday, with breakfast, lunch and dinner provision. Weekend requirements are more focused on preparing boxed meals and grab-and-go products.\n\nThe Ideal Candidate\n\nWe are looking for a confident, commercially aware Senior Head Chef with experience managing a busy, multi-outlet retail or contract catering operation.\n\nYou will need to be:\n\n• An accomplished kitchen leader, comfortable managing a team of eight.\n• Experienced in high-volume fresh-food production.\n• Creative and passionate about delivering interesting, accessible food.\n• Organised, hands-on and commercially astute.\n• Flexible enough to support hospitality requirements when needed.\n• Comfortable managing multiple service periods and different food concepts.",
      "title": "Senior Head Chef – Retail & Staff Dining, Monday to Friday",
      "description": "Senior Head Chef leading a team of eight across a busy retail and staff-dining operation for a London media and publishing business, around 1,800 people on site a day. Monday to Friday. £58,000.",
      "salaryCase": "single figure £58,000",
      "location": "Bermondsey",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": "SE1",
      "city": "London",
      "salaryMin": 58000,
      "salaryMax": 58000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "kitchen-pass.jpg"
    },
    {
      "ref": "HS-083",
      "catererId": "108312333",
      "sourceUrl": "https://www.caterer.com/job/hospitality-sous-chef-salary-44-000-plus-overtime-up-to-5-000/host-staffing-job108312333",
      "catererTitle": "Hospitality Sous Chef - Salary £44,000 plus overtime up to £5,000",
      "fullDescription": "Hospitality Sous Chef - Salary £44,000 plus overtime up to £5,000\n\nAn exciting opportunity for a highly capable Hospitality Head Chef or Senior Sous Chef to oversee a bespoke hospitality operation within a prestigious London media organisation.\n\nThis is a particularly interesting role for a chef who enjoys working in a high-profile environment, delivering everything from intimate private dining to executive entertaining and larger corporate events.\n\nThe operation is varied and often unpredictable, with a strong emphasis on quality, discretion, flexibility and delivering exactly what the client expects.\n\nThe Operation\n\nHospitality caters for a senior executive and C-suite client base, with events ranging from small private dining occasions to larger corporate functions.\n\nNumbers can vary considerably, from just one guest to events of 100–200 people.\n\nThe food offering includes:\n\n• Premium canapés and finger food.\n• Executive lunches and private dining.\n• Three-course dinners.\n• Bowl food and fork buffets.\n• Bespoke menus and last-minute requests.\n• Private entertaining and events at a second, separate entertainment property.\n\nThere is also a second location, which operates as a private entertainment venue. Food is prepared at the main kitchen and transported to the property, where there is an additional kitchen and butler service.\n\nEvents involving the second property can attract additional overtime, paid at double time.\n\nThe Role\n\nThis is a largely standalone kitchen position, with no permanent team directly reporting into the role. You will be responsible for the day-to-day delivery of the hospitality food operation, working closely with a particularly hands-on and visible client.\n\nThe client has high expectations and a very specific idea of what they want, particularly around flavour, presentation and menu innovation. Requirements can change at short notice, so the ability to remain calm, flexible and solution-focused is essential.\n\nResponsibilities will include:\n\n• Planning and executing bespoke hospitality menus.\n• Delivering everything from individual meals to events for 200 guests.\n• Preparing high-quality canapés, bowl food, buffets and formal dinners.\n• Managing last-minute changes and responding positively to client requests.\n• Maintaining exceptional food quality, presentation and consistency.\n• Managing ordering, stock, preparation and kitchen standards.\n• Coordinating food production for the second entertainment property.\n• Working closely with the client and wider hospitality team.\n• Supporting the retail kitchen with preparation during quieter hospitality periods.\n\nThe hospitality operation is highly seasonal and event-driven. August can be particularly quiet, while the main hospitality floor typically closes over the Christmas period, from Christmas Eve until the New Year.\n\nDuring quieter periods, there is the opportunity to support the retail kitchen, providing variety and continuity throughout the year.\n\nThe Ideal Candidate\n\nThis role would suit an accomplished Senior Sous Chef or an experienced Head Chef who is confident operating independently and delivering a genuinely personal hospitality service.\n\nSalary: £44,000 with an additional £3,000–£5,000 available for a more experienced Senior Sous Chef-level candidate, depending on suitability.\n\nYou will need to demonstrate:\n\n• Strong experience in premium corporate hospitality, private dining or high-end events.\n• Excellent culinary skills and an appreciation of flavour, presentation and innovation.\n• The ability to produce food to a consistently high standard, regardless of numbers.\n• Confidence working directly with demanding, senior-level clients.\n• A flexible, positive and responsive attitude to changing requirements.\n• Excellent organisational skills and the ability to work independently.\n• Absolute discretion and professionalism in a high-profile environment.",
      "title": "Hospitality Sous Chef – Executive Dining & Events",
      "description": "Hospitality Sous Chef running a largely standalone private dining and events kitchen for a London media organisation’s senior executives. £44,000, with up to £5,000 more for a more experienced candidate and overtime at double time for events at a second property.",
      "salaryCase": "C — £44,000 stored at both ends; the advert calls the extra £3,000–£5,000 overtime in its title and salary for experience in its body, so it goes in the text, not the range",
      "location": "Bermondsey",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": "SE1",
      "city": "London",
      "salaryMin": 44000,
      "salaryMax": 44000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "canapes-wine.jpg"
    },
    {
      "ref": "HS-084",
      "catererId": "108305411",
      "sourceUrl": "https://www.caterer.com/job/chef-de-partie-42k-live-in/host-staffing-job108305411",
      "catererTitle": "Chef de Partie 42K Live In",
      "fullDescription": "Chef de Partie - Beautiful Countryside Gastro Pub - £42K Package - Hampshire (SP11)\n\nLive-in accommodation available in staff house 3 miles away\n\nOwn transport ideally due to rural location\n\n• We are recruiting for a talented Chef de Partie to join a stunning countryside gastro pub in Hampshire.\n• This is a fantastic opportunity for a passionate chef looking to develop their skills in a high-quality kitchen, working with seasonal ingredients and producing beautifully presented dishes in a refined yet relaxed environment.\n• You will be working to a high standard of cookery under the guidance of an excellent Head Chef with a background at Michelin and Rosette level, offering a brilliant platform to progress your career.\n\nThe Package\n\n• £34,000 salary\n• Approximately £8,000 tronc share per year\n• 48 hours per week\n• Live-in accommodation available in a staff house approximately 3 miles from the pub\n\nThe Role\n\n• As Chef de Partie, you will run your own section and play a key role in delivering consistently high standards across the kitchen.\n\nYou'll be\n\n• Running a section during service with confidence and consistency\n• Supporting senior chefs with preparation and service\n• Ensuring high standards of food quality and presentation\n• Working with fresh, seasonal ingredients\n• Maintaining a clean and organised section\n• Contributing to a positive and professional kitchen environment\n\nAbout You\n\n• Experience as a Chef de Partie or a strong Demi Chef ready to step up\n• Passionate about fresh, high-quality food\n• Eager to learn and develop under strong mentorship\n• Calm and reliable during busy services\n• A team player with a positive attitude\n• Keen to build a long-term career within a high-quality kitchen\n\nThis is a brilliant opportunity to join a well-regarded countryside operation offering a £42K overall package, live-in accommodation and the chance to develop your skills under an experienced Head Chef in a high-level kitchen environment.\n\nApply now for a confidential conversation.",
      "title": "Chef de Partie – Countryside Gastro Pub, Live-In Available",
      "description": "Chef de Partie at a countryside gastro pub near Andover, under a Head Chef with a Michelin and Rosette background. £34,000 plus around £8,000 tronc, a £42,000 package. 48 hours a week; live-in available in a staff house 3 miles away.",
      "salaryCase": "base £34,000 to the advert’s own £42,000 package (salary + tronc)",
      "location": "Upton",
      "area": "Hampshire",
      "areaCounty": "hampshire",
      "areaRegion": "south-east",
      "postcode": "SP11",
      "city": "Andover",
      "salaryMin": 34000,
      "salaryMax": 42000,
      "salaryType": "annual",
      "employmentType": [
        "Full-time",
        "Permanent"
      ],
      "rtw": false,
      "banner": "country-pub-table.jpg"
    },
    {
      "ref": "HS-085",
      "catererId": "108308732",
      "sourceUrl": "https://www.caterer.com/job/pastry-sous-chef-mon-to-fri-agency/host-staffing-job108308732",
      "catererTitle": "Pastry Chef Agency - Mon to Fri",
      "fullDescription": "We are looking for Pastry Sous Chefs to work regularly, over November to December with Event caterers throughout London. Supporting a Top event caterer in their specialised Pastry Kitchen, helping with Prep for Desserts, Sweet canapés and Bowl food.\n\nMon to Fri Pastry Prep in The Daytime 8.00-17.00 + 1-2 evening functions on dinners that need pastry support.\n\nPay\n\n• Rate per Hour £18.74 (£21.00 Inclusive of Holiday) to £20.97 (£23.50 Inclusive of Holiday)\n• Sous Event, Lead Chef, Senior Lead and Head Event chef Roles\n• Hourly Rate Dependent on Client, Experience and Role.\n• Weekly Pay\n\nTimes of Work\n\n• Monday to Friday\n• 8am till 4.30m + Evening Functions\n• Evening Functions – It may suit you if you want extra work around a full-time job.\n• Some Weekends – To Support Functions, i.e. Weddings\n\nWhat the Work is\n\n• Volume event prep- canapés, Bowl food, Weddings, Film Premiers, seated plated dinners/banquets.\n• Crew and VIP Catering at Band, Film/TV Locations and Festivals.\n• Plating Up & Garnishing at Function\n\nLocation\n\n• Client kitchens are based throughout London to suit your home or work location.\n• Evening Functions –majority-based in London, so can suit your home or work location.\n• Weekend functions and weddings may be outside London.\n• Functions out of London – Travel Time and Travel Cost paid.\n• Taxis are provided if public transport is not available.\n\nExperience and Requirements\n\n• Relevant Chef Experience- Fresh Food and Volume.\n• Minimum experience needed: Pastry Sous Chef Level.\n\nLicence/Certifications:\n\n• Level 2 Food Safety Certificate\n• Allergen Training -Certificate\n• Your own Presentable chef whites, hat, apron, knives, and steel-toe cap safety shoes\n• Right to Work in the UK\n\nIf you are interested in a role, please apply now. We can arrange a call, and if it works for you, we will schedule an in-person meeting.",
      "title": "Agency Pastry Sous Chef – Event Caterers, Mon to Fri",
      "description": "Agency Pastry Sous Chef supporting top London event caterers’ pastry kitchens, Monday to Friday days plus some evening functions. £18.74–£20.97 an hour (£21.00–£23.50 including holiday pay), paid weekly.",
      "salaryCase": "hourly, as Caterer headlines it: £18.74 (ex holiday) to £23.50 (inc holiday), matching the HS-023 convention",
      "location": "London",
      "area": "Greater London",
      "areaCounty": "greater-london",
      "areaRegion": "london",
      "postcode": null,
      "city": "London",
      "salaryMin": 18.74,
      "salaryMax": 23.5,
      "salaryType": "hourly",
      "employmentType": [
        "Flexible",
        "Temporary"
      ],
      "rtw": true,
      "banner": "bakery-pastry.jpg"
    }
  ],
  "keep": [
    {
      "ref": "HS-023",
      "id": "92bb9e08-402b-4d24-9854-cb9b35952d55",
      "title": "Pastry Chef – Mon to Fri (Agency)",
      "sourceUrl": "https://www.caterer.com/job/agency-pastry-chef-mon-to-fri/host-staffing-job108334887",
      "why": "the same ongoing agency pastry role, same pay range, reworded; text refreshed",
      "set": {
        "full_description": "We’re looking for pastry chefs to join our team, with flexible opportunities to fit your schedule. Whether you’re interested in full-time hours, the occasional day or evening, a week here and there, or work through to the end of December, we’d be delighted to hear from you. You’ll be part of supporting some of the UK's biggest and most prestigious events.\n\nWe have Pastry Chef de Partie and Pastry Sous Chef positions available across London.\n\nPasrty Chef Pay\n\n• Hourly Paid or Day Rate for Band and Film Work\n• £17.40 (£19.50 Inc holiday) to £20.97 (£23.50 Inc Holiday)\n• Hourly Rate Dependent on Client, Experience and Role.\n• Weekly Pay\n\nTimes of Work\n\n• Monday to Friday\n• 8am till 4.30m + Evening Functions\n• Evening Functions – It may suit you if you want extra work around a full-time job.\n• Some Weekends – To Support Functions, i.e. Weddings\n\nWhat the Work is\n\n• Volume event prep- canapés, Bowl food, Weddings, Film Premiers, seated plated dinners/banquets.\n• Crew and VIP Catering at Band, Film/TV Locations and Festivals.\n• Plating Up & Garnishing at Function\n\nLocation\n\n• Client kitchens are based throughout London to suit your home or work location.\n• Evening Functions –majority-based in London, so can suit your home or work location.\n• Weekend functions and weddings may be outside London.\n• Functions out of London – Travel Time and Travel Cost paid.\n• Taxis are provided if public transport is not available.\n\nExperience and Requirements\n\n• Relevant Chef Experience- Fresh Food and Volume.\n• Minimum experience needed: Pastry Chef De Partie Level.\n\nLicence/Certifications:\n\n• Level 2 Food Safety Certificate\n• Allergen Training -Certificate\n• Your own Presentable chef whites, hat, apron, knives, and steel-toe cap safety shoes\n• Right to Work in the UK\n\nIf you are interested in a role, please apply now. We can arrange a call, and if it works for you, we will schedule an in-person meeting.",
        "description": "Agency Pastry Chef de Partie and Pastry Sous Chef work across London event caterers, Monday to Friday days plus evening functions and some weekends. £17.40–£20.97 an hour (£19.50–£23.50 including holiday pay), paid weekly."
      }
    },
    {
      "ref": "HS-057",
      "id": "62ffc0a1-b2bf-4a2f-a662-e11674003573",
      "title": "Head Chef – Private Dining & Events, 5-Star Hotel",
      "sourceUrl": "https://www.caterer.com/job/head-chef-private-dining-events-5-hotel-mayfair-ote-65-000/host-staffing-job108456957",
      "why": "re-posted by Host under a new Caterer link, body word for word identical",
      "set": {}
    }
  ],
  "archive": [
    {
      "ref": "HS-039",
      "id": "4cda1ca9-d22c-4fd9-97f6-4c6ecdc39a27",
      "title": "Sous Chef – Countryside Gastro Pub, 4 Day Week"
    },
    {
      "ref": "HS-053",
      "id": "446fc2e4-ba78-4780-a57a-883cc00dfefe",
      "title": "Chef de Partie – Private Members Club, Mostly Mon–Fri"
    },
    {
      "ref": "HS-054",
      "id": "4fffacf3-a021-42ae-8b2b-058eec5a241a",
      "title": "Pastry Chef de Partie – Japanese, 2 AA Rosette, 3.5 Days Off"
    },
    {
      "ref": "HS-055",
      "id": "81b5f72f-66bf-4e92-83b1-eb11a924208c",
      "title": "Breakfast Chef – 5-Star Hotel, 2 Michelin Keys, Daytime Hours"
    },
    {
      "ref": "HS-056",
      "id": "c5ecdaff-200a-4c12-8220-fcc8d257e9ed",
      "title": "General Manager – New Opening, Premium Gastro Pub, Chelsea"
    },
    {
      "ref": "HS-058",
      "id": "48579424-2b39-4c71-9465-3a33622fedb2",
      "title": "Chef de Partie – 5-Star Hotel, 2 AA Rosette, 2 Michelin Keys"
    },
    {
      "ref": "HS-059",
      "id": "acbfc5d4-ee99-43fe-a8a2-b758ceaf6b67",
      "title": "Sushi Sous Chef – Japanese, 2 AA Rosette, 3.5 Days Off"
    },
    {
      "ref": "HS-060",
      "id": "90798a5c-342c-4ec4-a2ed-46cde5957d1f",
      "title": "Senior Sous Chef – New Opening, Premium Pub & Restaurant"
    },
    {
      "ref": "HS-061",
      "id": "f5d1103d-1a3e-43e6-8089-9ca64ec89961",
      "title": "Deputy General Manager – New Opening, Premium Pub"
    },
    {
      "ref": "HS-062",
      "id": "088a2167-b9ea-4847-a15f-c2fc3d3e26ef",
      "title": "Events Sous Chef – Prestigious London Events Operation"
    },
    {
      "ref": "HS-063",
      "id": "d4c9db26-ed96-4e57-97bf-1c1e4a5cdd90",
      "title": "Executive Chef – London Event Catering"
    },
    {
      "ref": "HS-064",
      "id": "2fc901c8-21b5-4b4c-ac9d-ff085130d960",
      "title": "Head Chef – Premium Corporate Catering, City of London"
    },
    {
      "ref": "HS-065",
      "id": "0b3edd8c-9411-4658-ac86-cfda7c1042cb",
      "title": "General Manager – Countryside Gastro Pub, West Berkshire"
    },
    {
      "ref": "HS-066",
      "id": "098a4297-1c19-4ae7-a17b-645a49719886",
      "title": "Sous Chef – Countryside Gastro Pub, West Berkshire"
    },
    {
      "ref": "HS-067",
      "id": "fff495d8-2a49-487a-9ea9-6eec9f596f7d",
      "title": "Head Chef – New Opening, Premium Pub & Brasserie"
    },
    {
      "ref": "HS-068",
      "id": "a98d4d9c-268a-4520-9b8b-2f37baef4546",
      "title": "Head Chef – Cultural Venue Restaurant, Central London"
    },
    {
      "ref": "HS-069",
      "id": "904f1b93-bf0d-4ab7-a3f2-cfc8e8467d35",
      "title": "Chef de Partie – Members Club, Monday to Friday"
    },
    {
      "ref": "HS-070",
      "id": "78bedc09-4f6b-401f-9fee-e1f9671f19c1",
      "title": "Junior Sous Chef – 2 AA Rosette Seafood Restaurant, Mayfair"
    },
    {
      "ref": "HS-071",
      "id": "6b66ff47-0693-4451-969a-78cb27a32141",
      "title": "Sous Chef – 2 AA Rosette Seafood Restaurant, Mayfair"
    },
    {
      "ref": "HS-072",
      "id": "923a10a4-17a7-4f5f-ab42-b269d429e99d",
      "title": "Agency Chef de Partie – Mon to Fri, Events"
    },
    {
      "ref": "HS-073",
      "id": "33611569-3854-4033-9c0c-3570cf1e732f",
      "title": "Agency Chef de Partie – Mon to Fri, Flexible Shifts"
    },
    {
      "ref": "HS-074",
      "id": "ba3997a9-3737-4b48-9614-5b3226c07814",
      "title": "Agency Chef de Partie – Mon to Fri, Contract Catering"
    },
    {
      "ref": "HS-075",
      "id": "64d770ab-04f3-465b-979f-5721d53a43f6",
      "title": "Agency Pastry Chef – Event Caterer, South East London"
    }
  ]
}

const fails: string[] = []
const check = (ok: boolean, label: string) => { if (!ok) fails.push(label); console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}`) }

async function census(label: string) {
  const { count: board } = await supa.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'active')
  const { count: host } = await supa.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'active').eq('company', COMPANY)
  console.log(`${label.padEnd(8)}  board active: ${board}   Host active: ${host}`)
  return { board: board ?? -1, host: host ?? -1 }
}

async function main() {
  const { inserts: INSERT, keep: KEEP, archive: ARCHIVE } = DATA
  console.log(`\nHOST RECONCILE — 18 December 2026  [${DRY ? 'DRY RUN' : 'APPLYING'}]`)
  console.log(`${ARCHIVE.length} archives · ${INSERT.length} inserts · ${KEEP.length} updates\n`)

  // A live advert can reach real candidates through job_alerts.
  const { count: alerts } = await supa.from('job_alerts').select('*', { count: 'exact', head: true })
  console.log(`job_alerts rows: ${alerts}`)
  if ((alerts ?? 0) > 0) {
    console.error('STOPPING: job_alerts is not empty, so publishing adverts can email real candidates. Ask before continuing.')
    process.exit(1)
  }

  const before = await census('BEFORE')

  // ── THE RE-RUN GUARD ─────────────────────────────────────────────────────
  // Archives and updates are idempotent; inserts are not. Once applied, this
  // file is a RECORD, not a task.
  const { data: already, error: alreadyErr } = await supa.from('jobs')
    .select('job_reference').eq('company', COMPANY).in('job_reference', INSERT.map(a => a.ref))
  if (alreadyErr) throw alreadyErr
  if ((already?.length ?? 0) > 0) {
    console.error(`\nREFUSING: ${already!.length} of this reconcile's ${INSERT.length} references already exist:`)
    console.error(`  ${already!.map(r => r.job_reference).sort().join(', ')}`)
    console.error('This reconcile was applied and is a RECORD. A new reconcile takes a new date and fresh references.')
    process.exit(2)
  }
  // And by Caterer URL: a role already on the board under another reference
  // must not be inserted twice.
  const { data: byUrl, error: byUrlErr } = await supa.from('jobs')
    .select('job_reference, source_url').eq('company', COMPANY).eq('status', 'active')
    .in('source_url', INSERT.map(a => a.sourceUrl))
  if (byUrlErr) throw byUrlErr
  if ((byUrl?.length ?? 0) > 0) {
    console.error(`\nREFUSING: ${byUrl!.length} of these Caterer adverts are already live on the board:`)
    byUrl!.forEach(r => console.error(`  ${r.job_reference}  ${r.source_url}`))
    process.exit(2)
  }
  console.log(`re-run guard: none of ${INSERT.length} references or Caterer links exist yet\n`)

  // ── PHASE 1: ARCHIVE ─────────────────────────────────────────────────────
  console.log(`PHASE 1 — ARCHIVE ${ARCHIVE.length}  (live on the board, offline on Caterer)`)
  const archiveIds = ARCHIVE.map(a => a.id)
  const { data: toArchive, error: readErr } = await supa.from('jobs').select('id, company, status').in('id', archiveIds)
  if (readErr) throw readErr
  const eligible = (toArchive ?? []).filter(r => r.company === COMPANY && r.status === 'active')
  check(eligible.length === ARCHIVE.length, `all ${ARCHIVE.length} archive targets are Host Staffing and active before the write (found ${eligible.length})`)
  if (fails.length) { console.error('\nRefusing to write: the archive set is not what was expected.'); process.exit(1) }
  for (const a of ARCHIVE) {
    if (APPLY) {
      const { data, error } = await supa.from('jobs').update({ status: 'archived', archive_reason: 'gone_at_source' })
        .eq('id', a.id).eq('company', COMPANY).eq('status', 'active').select('id')
      if (error) throw error
      if (data?.length !== 1) { console.error(`  FAILED to archive ${a.ref} ${a.id}`); process.exit(1) }
    }
    console.log(`  ${DRY ? '[dry] ' : ''}archived  ${a.ref}  ${a.title}`)
  }

  // ── PHASE 2: INSERT ──────────────────────────────────────────────────────
  console.log(`\nPHASE 2 — INSERT ${INSERT.length}  (live on Caterer, not on the board)`)
  const inserted: string[] = []
  for (const ad of INSERT) {
    const row = {
      employer_id: EMPLOYER_ID,
      company: COMPANY,
      company_logo_url: LOGO,
      company_banner_url: BANNERS + ad.banner,
      title: ad.title,
      description: ad.description,
      full_description: ad.fullDescription,
      location: ad.location,
      area: ad.area,
      area_county: ad.areaCounty,
      area_region: ad.areaRegion,
      country: 'GB',
      full_location: ad.postcode ? { city: ad.city, postcode: ad.postcode, addressLine1: '' } : null,
      salary_min: ad.salaryMin,
      salary_max: ad.salaryMax,
      salary_type: ad.salaryType,
      employment_type: ad.employmentType,
      work_location: 'In person',
      category: 'hospitality',
      job_reference: ad.ref,
      source_url: ad.sourceUrl,
      // Read from each advert's own Licence/Certifications section, never
      // inferred from the role type (note §3).
      work_authorization: RIGHT_TO_WORK_VALUE(ad.rtw),
      is_recruiter_posting: true,
      status: 'active',
    }
    if (APPLY) {
      const { data, error } = await supa.from('jobs').insert(row).select('id')
      if (error) throw error
      inserted.push(data![0].id)
    }
    const pay = ad.salaryType === 'hourly' ? `£${ad.salaryMin.toFixed(2)}–£${ad.salaryMax.toFixed(2)}/hr` : `£${ad.salaryMin.toLocaleString('en-GB')}–£${ad.salaryMax.toLocaleString('en-GB')}`
    console.log(`  ${DRY ? '[dry] ' : ''}${ad.ref}  ${ad.title}`)
    console.log(`         ${ad.location}, ${ad.area}${ad.postcode ? ' (' + ad.postcode + ')' : ''} · ${pay} · ${ad.employmentType.join('/')} · right to work: ${ad.rtw ? 'stated' : 'not stated'} · ${ad.fullDescription.length} chars`)
    console.log(`         salary: ${ad.salaryCase}`)
    console.log(`         Caterer: "${ad.catererTitle}"  job${ad.catererId}`)
  }

  // ── PHASE 3: THE TWO THAT STAY ───────────────────────────────────────────
  console.log(`\nPHASE 3 — UPDATE ${KEEP.length}  (still live on Caterer)`)
  for (const k of KEEP) {
    const patch = { ...k.set, source_url: k.sourceUrl }
    if (APPLY) {
      const { data, error } = await supa.from('jobs').update(patch)
        .eq('id', k.id).eq('company', COMPANY).eq('status', 'active').select('id')
      if (error) throw error
      if (data?.length !== 1) { console.error(`  FAILED to update ${k.ref} ${k.id}`); process.exit(1) }
    }
    console.log(`  ${DRY ? '[dry] ' : ''}${k.ref}  ${k.title} — ${k.why}`)
    console.log(`         sets: ${Object.keys(patch).join(', ')}`)
  }

  const after = await census('\nAFTER')
  const expectHost = before.host - ARCHIVE.length + INSERT.length
  const expectBoard = before.board - ARCHIVE.length + INSERT.length
  if (DRY) {
    console.log(`\nDRY RUN — nothing written. Would be: board ${before.board} -> ${expectBoard}, Host ${before.host} -> ${expectHost}`)
    return
  }

  // ── READ BACK ────────────────────────────────────────────────────────────
  console.log('\nREAD-BACK — the inserted rows, every field the note governs')
  const { data: back, error: backErr } = await supa.from('jobs')
    .select('id, job_reference, title, area, area_county, area_region, full_location, salary_min, salary_max, salary_type, work_authorization, status, company, is_recruiter_posting, source_url, full_description')
    .in('id', inserted)
  if (backErr) throw backErr
  check(back!.length === INSERT.length, `all ${INSERT.length} inserted rows read back`)
  for (const ad of INSERT) {
    const r = back!.find(x => x.job_reference === ad.ref)
    if (!r) { check(false, `${ad.ref} read back`); continue }
    const pc = (r.full_location as any)?.postcode ?? null
    const ok = r.title === ad.title && r.area === ad.area && r.area_county === ad.areaCounty && r.area_region === ad.areaRegion &&
      pc === ad.postcode && Number(r.salary_min) === ad.salaryMin && Number(r.salary_max) === ad.salaryMax &&
      r.salary_type === ad.salaryType && (r.work_authorization ?? []).length === (ad.rtw ? 1 : 0) &&
      r.status === 'active' && r.company === COMPANY && r.is_recruiter_posting === true &&
      r.source_url === ad.sourceUrl && r.full_description === ad.fullDescription
    check(ok, `${ad.ref} ${ad.title}`)
  }
  console.log('\nREAD-BACK — the two kept rows')
  const { data: kept } = await supa.from('jobs').select('id, job_reference, status, source_url').in('id', KEEP.map(k => k.id))
  for (const k of KEEP) {
    const r = kept!.find(x => x.id === k.id)
    check(!!r && r.status === 'active' && r.source_url === k.sourceUrl, `${k.ref} active with its Caterer link`)
  }
  console.log('\nREAD-BACK — the archived rows')
  const { data: gone } = await supa.from('jobs').select('id, status, archive_reason').in('id', archiveIds)
  const stillActive = (gone ?? []).filter(r => r.status === 'active')
  check((gone ?? []).every(r => r.archive_reason === 'gone_at_source'), `all ${ARCHIVE.length} archived rows carry archive_reason gone_at_source`)
  check(stillActive.length === 0 && gone!.length === ARCHIVE.length, `all ${ARCHIVE.length} archive targets read back, ${stillActive.length} still active`)

  check(after.board === expectBoard, `board ${before.board} -> ${after.board} (expected ${expectBoard})`)
  check(after.host === expectHost, `Host ${before.host} -> ${after.host} (expected ${expectHost})`)
  console.log(`\n${fails.length === 0 ? 'ALL CHECKS PASSED' : `${fails.length} CHECK(S) FAILED`}`)
  if (fails.length) { fails.forEach(f => console.error(`  FAILED: ${f}`)); process.exit(1) }
}

main().catch(e => { console.error(e.message); process.exit(1) })
