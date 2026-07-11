/* ============================================================================
   SpellBomb word bank
   Structure: WORDS[category][obscurityShelf 1-5] = [words...]
   Shelf 1 = common, 5 = evil/special-only. room.tier paces the CLOCK;
   these obscurity shelves pace the WORDS (see pickWords in server.js).
   Keep every word lowercase; answers are compared case-insensitively.
   ============================================================================ */
const WORDS = {
  normal: {
    1: ["apple","water","table","music","school","banana","orange","happy","pencil","window","garden","yellow","monkey","rocket","summer","winter","pocket","market","button","ladder","mirror","basket","candle","jungle"],
    2: ["awkward","journey","enough","foreign","rhythm","answer","believe","cousin","february","island","neighbor","tomorrow","calendar","umbrella","chocolate","adventure","favorite","surprise","whistle","squirrel","knuckle","stubborn","curious","mystery","receive","daughter","language","weird"],
    3: ["silhouette","mischievous","camouflage","questionnaire","entrepreneur","conscience","maintenance","restaurant","privilege","separate","definitely","embarrass","occurrence","necessary","guarantee","bureaucracy","miniature","pronunciation","acknowledgment","surveillance","vacuum","cemetery","playwright","colleague","fluorescent","khaki","yacht","subtle","gauge","license"],
    4: ["rendezvous","serendipity","idiosyncrasy","surreptitious","sacrilegious","juxtaposition","gossamer","ubiquitous","cacophony","ephemeral","labyrinth","mnemonic","connoisseur","chiaroscuro","onomatopoeia","conscientious","zeitgeist","bourgeois","kaleidoscope","perseverance","quintessential","reminiscence","picturesque","dilapidated","rhapsody","millennium","pharaoh","colonel","fuchsia","pneumatic"],
    5: ["antidisestablishmentarianism","supercalifragilisticexpialidocious","floccinaucinihilipilification","otorhinolaryngology","triskaidekaphobia","worcestershire"]
  },
  meme: {
    1: ["vibe","yeet","drip","based","sigma","goated","cringe","salty","bet","flex","ghosted","simp","stan","mood","slay","bruh","noob","toxic","troll","viral","meme","spam"],
    2: ["unhinged","ratio","gaslight","doomscroll","delulu","clout","streamer","hashtag","trending","cancelled","podcast","filter","emoji","subtweet","lurker","mainstream","glitch","upload","rizz","mewing","lowkey","highkey"],
    3: ["shenanigans","bamboozled","kerfuffle","copypasta","influencer","monetize","aesthetic","parasocial","brainrot","notification","subscription","verification","engagement","clickbait","misinformation","livestream","unsubscribe","screenshot","compilation","shadowban","tomfoolery","malarkey","nincompoop"],
    4: ["discombobulated","flabbergasted","absquatulate","cattywampus","lollygagging","snollygoster","widdershins","brouhaha","hullabaloo","persnickety","gobbledygook","balderdash","codswallop","rigmarole","hootenanny","whippersnapper","skulduggery","gallivanting"]
  },
  school: {
    1: ["ruler","teacher","eraser","recess","folder","locker","crayon","notebook","chalk","backpack","marker","lunchbox","essay","grade","desk","stapler","binder","poster","spelling","reading","pastel","report"],
    2: ["algebra","grammar","science","library","principal","homework","subject","geometry","history","geography","chemistry","biology","physics","semester","syllabus","paragraph","sentence","calculator","dictionary","assignment","detention","cafeteria","gymnasium","fraction"],
    3: ["photosynthesis","mitochondria","parallelogram","bibliography","hypotenuse","isosceles","metamorphosis","circumference","denominator","quadrilateral","thesaurus","encyclopedia","perpendicular","equilibrium","chlorophyll","punctuation","apostrophe","exaggerate","curriculum","archaeologist","plagiarism","parliament"],
    4: ["chrysanthemum","hieroglyphics","pterodactyl","trigonometry","baccalaureate","valedictorian","mnemonic","epistemology","matriculation","extracurricular","dissertation","onomastics"],
    5: ["deoxyribonucleic","archaeopteryx","sesquipedalian"]
  },
  medical: {
    1: ["nurse","fever","clinic","tablet","doctor","bandage","pulse","cough","sneeze","tissue","vitamin","germ","virus","brain","heart","lungs","elbow","ankle","bruise","blister","dentist","checkup","plasma","vein","gauze","vial","yeast","mold","culture","protein","fungus","posture"],
    2: ["stomach","allergy","vaccine","symptom","therapy","muscle","appendix","asthma","bacteria","digestion","fracture","hygiene","immune","infection","medicine","nausea","oxygen","skeleton","surgery","thermometer","tonsils","vertigo","wheelchair","dosage","serum","syringe","artery","lancet","specimen","platelets","microbe","spore","antibody","enzyme","agar","colony","sterilize","incubate","parasite","anatomy","nutrition","glucose","insulin","diabetes","diagnosis"],
    3: ["pneumonia","diarrhea","arthritis","migraine","anesthesia","hemorrhage","cardiologist","dehydration","epidemic","laryngitis","ligament","metabolism","pediatrician","prescription","quarantine","respiratory","stethoscope","tourniquet","vaccination","physician","catheter","triage","cartilage","hematoma","capillary","centrifuge","antiseptic","coagulation","pathogen","antigen","salmonella","listeria","penicillin","virology","protozoa","amoeba","pipette","physiology","prognosis","cholesterol","hypertension"],
    4: ["subcutaneous","myocardium","diaphragm","hemoglobin","aneurysm","jaundice","embolism","auscultation","cerebellum","esophagus","phlegm","hypochondriac","defibrillator","epiglottis","ophthalmologist","phlebotomy","venipuncture","hemolysis","anticoagulant","phlebotomist","fibrinogen","bacillus","streptococcus","flagella","cardiovascular","rehabilitation","physiotherapy","kinesiology","epidemiology"],
    5: ["otorhinolaryngology","sphygmomanometer","electroencephalogram","gastroenterologist","staphylococcus","immunodeficiency","anesthesiologist"]
  },
  animals: {
    1: ["tiger","zebra","panda","eagle","shark","whale","otter","camel","koala","gecko","moose","bison","raven","cobra","llama","sloth","ferret","badger","beaver","falcon","turtle","donkey","walrus","hyena"],
    2: ["penguin","dolphin","giraffe","ostrich","raccoon","cheetah","leopard","gorilla","hamster","hedgehog","jaguar","kangaroo","lobster","meerkat","octopus","panther","pelican","platypus","reindeer","scorpion","toucan","vulture","weasel","iguana"],
    3: ["chameleon","orangutan","porcupine","rhinoceros","salamander","tarantula","wolverine","armadillo","barracuda","chinchilla","hippopotamus","porpoise","pheasant","caterpillar","dragonfly","wilderness","avalanche","archipelago","peninsula","tortoise","narwhal","capybara","mongoose"],
    4: ["coelacanth","axolotl","chihuahua","dachshund","cephalopod","crustacean","invertebrate","paramecium","tyrannosaurus","bioluminescence","numbat","quokka","okapi","cassowary","echidna","pangolin","wildebeest","marsupial","ptarmigan"]
  },
  food: {
    1: ["pizza","taco","mango","bacon","salad","honey","butter","cookie","donut","waffle","noodle","cheese","grape","lemon","olive","peach","toast","syrup","muffin","pickle","cherry","pasta","bagel","melon","sushi","ramen","curry","salsa","chips","steak","gravy","jelly","fudge","nacho"],
    2: ["pretzel","avocado","broccoli","burrito","cinnamon","cupcake","ketchup","lasagna","omelet","pancake","popcorn","sandwich","sausage","smoothie","spinach","tortilla","vanilla","yogurt","oatmeal","granola","coconut","pepperoni","meatball","brownie","dumpling","hummus","wonton","churros","tempura","paneer"],
    3: ["spaghetti","zucchini","guacamole","quesadilla","mozzarella","parmesan","croissant","cappuccino","artichoke","asparagus","cauliflower","mayonnaise","barbecue","macaroni","pistachio","raspberry","tangerine","marshmallow","licorice","espresso","teriyaki","tiramisu","kimchi","quiche","gyoza","burrata","pierogi","schnitzel","pastrami","calzone","biryani","empanada","ceviche","pancetta","bratwurst"],
    4: ["charcuterie","prosciutto","gnocchi","bruschetta","tzatziki","quinoa","ratatouille","focaccia","gazpacho","paella","sauerkraut","jambalaya","chimichurri","baklava","falafel","macaron","edamame","hollandaise","ciabatta","beignet","bibimbap","gochujang","sriracha","croquette"],
    5: ["vichyssoise","bouillabaisse","croquembouche","bourguignon"]
  },
  tech: {
    1: ["laptop","robot","pixel","email","wifi","click","screen","mouse","coding","gamer","laser","drone","cable","modem","reboot","webcam","avatar","cursor","folder","backup","widget","gadget","server","browser","tablet","charger","printer","battery"],
    2: ["bluetooth","software","hardware","download","firewall","gigabyte","joystick","monitor","password","router","terabyte","username","website","wireless","console","graphics","headphones","microphone","desktop","ethernet","charging","speaker","antenna","hotspot","keyboard","database","streaming","upgrade"],
    3: ["encryption","motherboard","peripheral","processor","resolution","simulation","spreadsheet","semiconductor","cybersecurity","multiplayer","compression","subroutine","firmware","animation","latency","algorithm","bandwidth","gigahertz","cryptocurrency","hologram","telemetry","biometrics","blockchain","javascript","serverless","webhook","quantum"],
    4: ["asynchronous","virtualization","nanotechnology","pseudocode","heuristic","steganography","cryptography","obfuscation","middleware","idempotent","polymorphism","concurrency","quaternion","deprecation","kubernetes","orchestration","microservices","containerization","refactoring"]
  },
  gaming: {
    1: ["quest","combo","loot","mana","guild","arcade","spawn","cheat","score","raid","level","sword","potion","boss","dungeon","streak","badge","health","enemy","portal","arrow","shield","cheese","sweaty","farming","tryhard","whiff","camp","pog","sus","clutch"],
    2: ["respawn","checkpoint","inventory","speedrun","sandbox","headshot","tutorial","minimap","hitbox","esports","powerup","cutscene","sidequest","keybind","modding","campaign","cooldown","critical","platformer","controller","emulator","strategy","poggers","noscope","aimbot","smurfing","griefing","ragequit","backseat","wallhack"],
    3: ["achievement","leaderboard","matchmaking","walkthrough","permadeath","roguelike","procedural","juggernaut","immersion","spectator","tournament","mechanics","franchise","projectile","teleporter","expansion","collectible","hardcore","penalty","spectate","metagame","kiting","ganking","sweatlord","speedrunner","pwned","cheesing","netcode"],
    4: ["metroidvania","machinima","isometric","rasterization","ludology","novelization","cinematics","minmaxing","theorycrafting","backcompat","gitgud"]
  },
  names: {
    1: ["emma","liam","noah","olivia","mason","sophia","lucas","mia","ethan","ava","jacob","henry","grace","leo","ruby","oscar","jack","lily","max","chloe","daniel","sarah"],
    2: ["gabriel","isabella","sebastian","penelope","theodore","natalie","dominic","eleanor","charlotte","benjamin","victoria","zachary","madeline","nathaniel","harrison","scarlett","xavier","vivian","cassandra","gregory","meredith","fiona"],
    3: ["guinevere","anastasia","evangeline","maximilian","seraphina","alejandro","katarina","montgomery","genevieve","phoebe","giselle","lorelei","octavia","peregrine","rosalind","thaddeus","ophelia","cordelia","demetrius","isadora"],
    4: ["bartholomew","persephone","giuseppe","siobhan","hermione","aloysius","beauregard","xiomara","ignatius","archimedes","euphemia","montague"],
    5: ["scheherazade","nebuchadnezzar","tutankhamun"]
  },
  overwatch: {
    1: ["tracer","mercy","reaper","sombra","orisa","moira","sigma","echo","ashe","hanzo","genji","zarya","pharah","mauga","venture","juno","reyes","sniper","healer","tank","medic","hitscan","payload","spawn","peel","diff","smurf","carry"],
    2: ["widowmaker","roadhog","zenyatta","baptiste","brigitte","torbjorn","symmetra","kiriko","illari","lifeweaver","reinhardt","cassidy","sojourn","ramattra","junkrat","winston","bastion","wrecking","ultimate","cooldown","headshot","deflect","discord","overtime","dorado","hanamura","numbani","hollywood","rialto","havana","busan","junkertown","onetrick","backfill","stagger"],
    3: ["overwatch","resurrect","translocator","suppression","annihilation","elimination","flashbang","deflection","ricochet","projectile","barrier","regeneration","immortality","synchronize","counterattack","positioning","crossfire","ability","competitive","reconnaissance","gibraltar","ilios","anubis","earthshatter","dragonblade","deadeye","whipshot","amplification","pharmercy","antiheal","lindholm","amari"],
    4: ["eichenwalde","volskaya","junkenstein","lijiang","zaryanova","ogundimu","colomar","shambali","adawe","lacroix","vishkar","petras"],
    5: ["synchronization","invulnerability","counterintelligence","reconfiguration","decontamination"]
  },
  pokemon: {
    1: ["pikachu","eevee","mew","ditto","snorlax","squirtle","bulbasaur","charmander","meowth","magikarp","onix","abra","machop","geodude","vulpix","poliwag","zubat","lapras","mewtwo","togepi","pokeball","pokedex","shiny","trainer"],
    2: ["jigglypuff","psyduck","gastly","gyarados","dragonite","charizard","blastoise","venusaur","butterfree","nidoking","clefairy","wigglytuff","ninetales","arcanine","alakazam","machamp","rapidash","hitmonlee","weezing","chansey","scyther","vaporeon","jolteon","flareon","umbreon","espeon","sylveon","lugia","groudon","evolution","legendary"],
    3: ["kangaskhan","dragonair","aerodactyl","omanyte","kabutops","articuno","zapdos","moltres","typhlosion","meganium","sudowoodo","girafarig","heracross","houndoom","tyranitar","celebi","entei","raikou","suicune","cyndaquil","totodile","chikorita","rayquaza","kyogre","deoxys","jirachi","incineroar","primarina","dragapult","corviknight","noivern"],
    4: ["feraligatr","chandelure","ferrothorn","reuniclus","gothitelle","scolipede","galvantula","hydreigon","volcarona","virizion","meloetta","decidueye","toxtricity","grimmsnarl","copperajah","regieleki","regidrago","enamorus","quaquaval","skeledirge","meowscarada"]
  },
  athletes: {
    1: ["messi","ronaldo","lebron","kobe","curry","brady","serena","tiger","bolt","jordan","shaq","pele","neymar","durant","ali","osaka","phelps","biles","beckham","zidane","haaland","judge"],
    2: ["federer","nadal","mahomes","ohtani","ichiro","hamilton","jokic","mbappe","crosby","mcdavid","maradona","zlatan","senna","pirlo","buffon","modric","lukaku","alcaraz","griffey","jeter","iverson","yamal"],
    3: ["djokovic","gretzky","verstappen","giannis","ovechkin","ledecky","ronaldinho","embiid","medvedev","sabalenka","schumacher","doncic","tsitsipas","kipchoge"],
    4: ["antetokounmpo","ibrahimovic","lewandowski","wembanyama","swiatek","shevchenko","mkhitaryan","aubameyang","griezmann"]
  },
  anime: {
    1: ["naruto","goku","luffy","anime","manga","sensei","ninja","sasuke","sakura","hinata","vegeta","gohan","zoro","nami","mecha","chibi","dojo","titan","levi","deku","jojo","gundam"],
    2: ["senpai","kakashi","otaku","itachi","madara","boruto","bakugo","tanjiro","nezuko","eren","mikasa","armin","shonen","kawaii","cosplay","saitama","genos","hokage","bankai","totoro","berserk","isekai","waifu"],
    3: ["jiraiya","todoroki","inosuke","zenitsu","sharingan","rasengan","shinigami","akatsuki","tsundere","doraemon","gintama","sukuna","mangaka","seinen","yugioh"],
    4: ["evangelion","ghibli","mononoke","jujutsu","tokusatsu","nichijou","haikyuu","josei"]
  },
  hardwords: {
    1: ["laugh","tough","break","ocean","again","month","sugar","busy","once","friend","phone","early","heavy","learn","could","would","should","honest","hour","world"],
    2: ["wednesday","receipt","doubt","sword","listen","castle","knife","wrist","thumb","autumn","biscuit","minute","choir","tongue","straight","answer","island","weird","stomach","whistle"],
    3: ["definitely","restaurant","necessary","embarrass","separate","accommodate","occasionally","immediately","government","environment","temperature","vegetable","jewelry","acquire","beginning","rhythm","conscience","champagne","sergeant","mischievous"],
    4: ["colonel","queue","bologna","lieutenant","maneuver","aisle","fuchsia","pharaoh","subpoena","mnemonic","silhouette","bureaucracy"]
  },
  geography: {
    1: ["river","ocean","desert","island","valley","canyon","forest","beach","cliff","plain","lake","delta","coast","volcano","africa","europe","brazil","canada","france","china","japan","egypt","india","texas"],
    2: ["tundra","glacier","continent","equator","latitude","longitude","savanna","monsoon","atlas","compass","tropics","mexico","germany","russia","australia","kenya","norway","sweden","portugal","argentina","peninsula","sahara","amazon","pacific"],
    3: ["hemisphere","plateau","meridian","morocco","switzerland","himalayas","mississippi","tennessee","connecticut","philippines","madagascar","ethiopia","venezuela","guatemala","colombia","scandinavia","antarctica","archipelago","luxembourg","kathmandu"],
    4: ["massachusetts","mediterranean","nicaragua","caribbean","kyrgyzstan","azerbaijan","liechtenstein","albuquerque","reykjavik","dubrovnik","marrakech","isthmus","fjord"]
  },
  spanish: {
    1: ["hola","adios","amigo","agua","casa","gato","perro","libro","playa","sol","luna","fiesta","siesta","madre","padre","rojo","azul","verde","uno","dos","tres","feliz"],
    2: ["gracias","escuela","ventana","zapato","hermano","cocina","familia","trabajo","ciudad","semana","tiempo","dinero","pescado","naranja","manzana","caballo","abuela","mochila","queso","huevo","jueves"],
    3: ["mariposa","estrella","cerveza","bienvenido","biblioteca","aeropuerto","computadora","desayuno","universidad","restaurante","escritorio","enfermedad","cocodrilo"],
    4: ["ferrocarril","mantequilla","zanahoria","refrigerador","murcielago","ayuntamiento","extraordinario","imprescindible","escalofriante","aproximadamente"]
  }
};

module.exports = { WORDS };
