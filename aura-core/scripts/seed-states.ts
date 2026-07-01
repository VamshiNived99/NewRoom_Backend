/**
 * One-shot seeder that writes state config JSON files for all
 * 28 Indian states + 8 Union Territories into /aura-core/states/.
 *
 * Each JSON follows the same schema as telangana.json.
 * RSS feeds are curated from The Hindu, Indian Express, and Times of India —
 * feeds without a known city/state URL fall back to `other-states` + national.
 *
 * Run: `tsx scripts/seed-states.ts`
 */
import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

interface Feed { name: string; url: string; priority?: number; category?: string }
interface StateData {
  state: string;
  displayName: string;
  language: string;
  priority: number;
  districts: string[];
  rssFeeds: Feed[];
}

const NATIONAL: Feed[] = [
  { name: 'The Hindu - National', url: 'https://www.thehindu.com/news/national/feeder/default.rss', priority: 5, category: 'national' },
  { name: 'The Hindu - Other States', url: 'https://www.thehindu.com/news/national/other-states/feeder/default.rss', priority: 4, category: 'national' },
];

const th = (slug: string, label: string, pri = 8): Feed =>
  ({ name: `The Hindu - ${label}`, url: `https://www.thehindu.com/news/national/${slug}/feeder/default.rss`, priority: pri, category: 'general' });
const thCity = (slug: string, label: string, pri = 8): Feed =>
  ({ name: `The Hindu - ${label}`, url: `https://www.thehindu.com/news/cities/${slug}/feeder/default.rss`, priority: pri, category: 'general' });
const ie = (slug: string, label: string, pri = 7): Feed =>
  ({ name: `Indian Express - ${label}`, url: `https://indianexpress.com/section/cities/${slug}/feed/`, priority: pri, category: 'general' });
const toi = (id: string, label: string, pri = 7): Feed =>
  ({ name: `Times of India - ${label}`, url: `https://timesofindia.indiatimes.com/rssfeeds/${id}.cms`, priority: pri, category: 'general' });
const n18 = (slug: string, label: string, pri = 6): Feed =>
  ({ name: `News18 - ${label}`, url: `https://www.news18.com/rss/${slug}.xml`, priority: pri, category: 'general' });

const states: StateData[] = [
  // === 28 STATES ===
  {
    state: 'andhra-pradesh', displayName: 'Andhra Pradesh', language: 'te', priority: 9,
    districts: ['Alluri Sitharama Raju','Anakapalli','Anantapur','Annamayya','Bapatla','Chittoor','East Godavari','Eluru','Guntur','Kadapa','Kakinada','Konaseema','Krishna','Kurnool','Nandyal','Nellore','NTR','Palnadu','Parvathipuram Manyam','Prakasam','Sri Sathya Sai','Srikakulam','Tirupati','Visakhapatnam','Vizianagaram','West Godavari'],
    rssFeeds: [ th('andhra-pradesh','Andhra Pradesh'), thCity('Vijayawada','Vijayawada'), thCity('Visakhapatnam','Visakhapatnam'), ...NATIONAL ],
  },
  {
    state: 'arunachal-pradesh', displayName: 'Arunachal Pradesh', language: 'en', priority: 5,
    districts: ['Anjaw','Changlang','Dibang Valley','East Kameng','East Siang','Kamle','Kra Daadi','Kurung Kumey','Lohit','Longding','Lower Dibang Valley','Lower Siang','Lower Subansiri','Namsai','Papum Pare','Shi Yomi','Siang','Tawang','Tirap','Upper Siang','Upper Subansiri','West Kameng','West Siang'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'assam', displayName: 'Assam', language: 'as', priority: 7,
    districts: ['Baksa','Barpeta','Biswanath','Bongaigaon','Cachar','Charaideo','Chirang','Darrang','Dhemaji','Dhubri','Dibrugarh','Dima Hasao','Goalpara','Golaghat','Hailakandi','Hojai','Jorhat','Kamrup','Kamrup Metropolitan','Karbi Anglong','Karimganj','Kokrajhar','Lakhimpur','Majuli','Morigaon','Nagaon','Nalbari','Sivasagar','Sonitpur','South Salmara-Mankachar','Tinsukia','Udalguri','West Karbi Anglong'],
    rssFeeds: [ n18('assam-northeast','Assam & NE'), ...NATIONAL ],
  },
  {
    state: 'bihar', displayName: 'Bihar', language: 'hi', priority: 8,
    districts: ['Araria','Arwal','Aurangabad','Banka','Begusarai','Bhagalpur','Bhojpur','Buxar','Darbhanga','East Champaran','Gaya','Gopalganj','Jamui','Jehanabad','Kaimur','Katihar','Khagaria','Kishanganj','Lakhisarai','Madhepura','Madhubani','Munger','Muzaffarpur','Nalanda','Nawada','Patna','Purnia','Rohtas','Saharsa','Samastipur','Saran','Sheikhpura','Sheohar','Sitamarhi','Siwan','Supaul','Vaishali','West Champaran'],
    rssFeeds: [ n18('bihar-jharkhand','Bihar & Jharkhand'), th('other-states','Bihar coverage'), ...NATIONAL ],
  },
  {
    state: 'chhattisgarh', displayName: 'Chhattisgarh', language: 'hi', priority: 7,
    districts: ['Balod','Baloda Bazar','Balrampur','Bastar','Bemetara','Bijapur','Bilaspur','Dantewada','Dhamtari','Durg','Gariaband','Gaurela-Pendra-Marwahi','Janjgir-Champa','Jashpur','Kabirdham','Kanker','Kondagaon','Korba','Koriya','Mahasamund','Manendragarh-Chirmiri-Bharatpur','Mohla-Manpur-Ambagarh Chowki','Mungeli','Narayanpur','Raigarh','Raipur','Rajnandgaon','Sakti','Sarangarh-Bilaigarh','Sukma','Surajpur','Surguja'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'goa', displayName: 'Goa', language: 'en', priority: 6,
    districts: ['North Goa','South Goa'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'gujarat', displayName: 'Gujarat', language: 'gu', priority: 8,
    districts: ['Ahmedabad','Amreli','Anand','Aravalli','Banaskantha','Bharuch','Bhavnagar','Botad','Chhota Udepur','Dahod','Dang','Devbhoomi Dwarka','Gandhinagar','Gir Somnath','Jamnagar','Junagadh','Kachchh','Kheda','Mahisagar','Mehsana','Morbi','Narmada','Navsari','Panchmahal','Patan','Porbandar','Rajkot','Sabarkantha','Surat','Surendranagar','Tapi','Vadodara','Valsad'],
    rssFeeds: [ ie('ahmedabad','Ahmedabad'), toi('-2128821153','Ahmedabad'), ...NATIONAL ],
  },
  {
    state: 'haryana', displayName: 'Haryana', language: 'hi', priority: 7,
    districts: ['Ambala','Bhiwani','Charkhi Dadri','Faridabad','Fatehabad','Gurugram','Hisar','Jhajjar','Jind','Kaithal','Karnal','Kurukshetra','Mahendragarh','Nuh','Palwal','Panchkula','Panipat','Rewari','Rohtak','Sirsa','Sonipat','Yamunanagar'],
    rssFeeds: [ n18('haryana','Haryana'), ie('chandigarh','Chandigarh region'), ...NATIONAL ],
  },
  {
    state: 'himachal-pradesh', displayName: 'Himachal Pradesh', language: 'hi', priority: 6,
    districts: ['Bilaspur','Chamba','Hamirpur','Kangra','Kinnaur','Kullu','Lahaul and Spiti','Mandi','Shimla','Sirmaur','Solan','Una'],
    rssFeeds: [ n18('himachal-pradesh','Himachal'), ...NATIONAL ],
  },
  {
    state: 'jharkhand', displayName: 'Jharkhand', language: 'hi', priority: 7,
    districts: ['Bokaro','Chatra','Deoghar','Dhanbad','Dumka','East Singhbhum','Garhwa','Giridih','Godda','Gumla','Hazaribagh','Jamtara','Khunti','Koderma','Latehar','Lohardaga','Pakur','Palamu','Ramgarh','Ranchi','Sahibganj','Saraikela Kharsawan','Simdega','West Singhbhum'],
    rssFeeds: [ n18('bihar-jharkhand','Jharkhand'), ...NATIONAL ],
  },
  {
    state: 'karnataka', displayName: 'Karnataka', language: 'kn', priority: 9,
    districts: ['Bagalkot','Ballari','Belagavi','Bengaluru Rural','Bengaluru Urban','Bidar','Chamarajanagar','Chikballapur','Chikkamagaluru','Chitradurga','Dakshina Kannada','Davanagere','Dharwad','Gadag','Hassan','Haveri','Kalaburagi','Kodagu','Kolar','Koppal','Mandya','Mysuru','Raichur','Ramanagara','Shivamogga','Tumakuru','Udupi','Uttara Kannada','Vijayanagara','Vijayapura','Yadgir'],
    rssFeeds: [ th('karnataka','Karnataka'), thCity('bangalore','Bengaluru'), ie('bangalore','Bengaluru'), n18('karnataka','Karnataka'), ...NATIONAL ],
  },
  {
    state: 'kerala', displayName: 'Kerala', language: 'ml', priority: 9,
    districts: ['Alappuzha','Ernakulam','Idukki','Kannur','Kasaragod','Kollam','Kottayam','Kozhikode','Malappuram','Palakkad','Pathanamthitta','Thiruvananthapuram','Thrissur','Wayanad'],
    rssFeeds: [ th('kerala','Kerala'), thCity('Thiruvananthapuram','Thiruvananthapuram'), thCity('Kochi','Kochi'), ...NATIONAL ],
  },
  {
    state: 'madhya-pradesh', displayName: 'Madhya Pradesh', language: 'hi', priority: 8,
    districts: ['Agar Malwa','Alirajpur','Anuppur','Ashoknagar','Balaghat','Barwani','Betul','Bhind','Bhopal','Burhanpur','Chachaura','Chhatarpur','Chhindwara','Damoh','Datia','Dewas','Dhar','Dindori','Guna','Gwalior','Harda','Hoshangabad','Indore','Jabalpur','Jhabua','Katni','Khandwa','Khargone','Maihar','Mandla','Mandsaur','Morena','Nagda','Narsinghpur','Neemuch','Niwari','Panna','Raisen','Rajgarh','Ratlam','Rewa','Sagar','Satna','Sehore','Seoni','Shahdol','Shajapur','Sheopur','Shivpuri','Sidhi','Singrauli','Tikamgarh','Ujjain','Umaria','Vidisha'],
    rssFeeds: [ n18('madhya-pradesh','Madhya Pradesh'), ...NATIONAL ],
  },
  {
    state: 'maharashtra', displayName: 'Maharashtra', language: 'mr', priority: 9,
    districts: ['Ahmednagar','Akola','Amravati','Aurangabad','Beed','Bhandara','Buldhana','Chandrapur','Dhule','Gadchiroli','Gondia','Hingoli','Jalgaon','Jalna','Kolhapur','Latur','Mumbai City','Mumbai Suburban','Nagpur','Nanded','Nandurbar','Nashik','Osmanabad','Palghar','Parbhani','Pune','Raigad','Ratnagiri','Sangli','Satara','Sindhudurg','Solapur','Thane','Wardha','Washim','Yavatmal'],
    rssFeeds: [ thCity('mumbai','Mumbai'), ie('mumbai','Mumbai'), ie('pune','Pune'), toi('-2128838597','Mumbai'), ...NATIONAL ],
  },
  {
    state: 'manipur', displayName: 'Manipur', language: 'en', priority: 5,
    districts: ['Bishnupur','Chandel','Churachandpur','Imphal East','Imphal West','Jiribam','Kakching','Kamjong','Kangpokpi','Noney','Pherzawl','Senapati','Tamenglong','Tengnoupal','Thoubal','Ukhrul'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'meghalaya', displayName: 'Meghalaya', language: 'en', priority: 5,
    districts: ['East Garo Hills','East Jaintia Hills','East Khasi Hills','North Garo Hills','Ri Bhoi','South Garo Hills','South West Garo Hills','South West Khasi Hills','West Garo Hills','West Jaintia Hills','West Khasi Hills'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'mizoram', displayName: 'Mizoram', language: 'en', priority: 5,
    districts: ['Aizawl','Champhai','Hnahthial','Khawzawl','Kolasib','Lawngtlai','Lunglei','Mamit','Saiha','Saitual','Serchhip'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'nagaland', displayName: 'Nagaland', language: 'en', priority: 5,
    districts: ['Chumukedima','Dimapur','Kiphire','Kohima','Longleng','Mokokchung','Mon','Niuland','Noklak','Peren','Phek','Shamator','Tseminyu','Tuensang','Wokha','Zunheboto'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'odisha', displayName: 'Odisha', language: 'or', priority: 8,
    districts: ['Angul','Balangir','Balasore','Bargarh','Bhadrak','Boudh','Cuttack','Debagarh','Dhenkanal','Gajapati','Ganjam','Jagatsinghpur','Jajpur','Jharsuguda','Kalahandi','Kandhamal','Kendrapara','Kendujhar','Khordha','Koraput','Malkangiri','Mayurbhanj','Nabarangpur','Nayagarh','Nuapada','Puri','Rayagada','Sambalpur','Subarnapur','Sundargarh'],
    rssFeeds: [ n18('odisha','Odisha'), ...NATIONAL ],
  },
  {
    state: 'punjab', displayName: 'Punjab', language: 'pa', priority: 7,
    districts: ['Amritsar','Barnala','Bathinda','Faridkot','Fatehgarh Sahib','Fazilka','Ferozepur','Gurdaspur','Hoshiarpur','Jalandhar','Kapurthala','Ludhiana','Malerkotla','Mansa','Moga','Muktsar','Nawanshahr','Pathankot','Patiala','Rupnagar','Sahibzada Ajit Singh Nagar','Sangrur','Tarn Taran'],
    rssFeeds: [ ie('chandigarh','Chandigarh & Punjab'), n18('punjab','Punjab'), ...NATIONAL ],
  },
  {
    state: 'rajasthan', displayName: 'Rajasthan', language: 'hi', priority: 8,
    districts: ['Ajmer','Alwar','Banswara','Baran','Barmer','Bharatpur','Bhilwara','Bikaner','Bundi','Chittorgarh','Churu','Dausa','Dholpur','Dungarpur','Ganganagar','Hanumangarh','Jaipur','Jaisalmer','Jalore','Jhalawar','Jhunjhunu','Jodhpur','Karauli','Kota','Nagaur','Pali','Pratapgarh','Rajsamand','Sawai Madhopur','Sikar','Sirohi','Tonk','Udaipur'],
    rssFeeds: [ n18('rajasthan','Rajasthan'), ...NATIONAL ],
  },
  {
    state: 'sikkim', displayName: 'Sikkim', language: 'en', priority: 5,
    districts: ['East Sikkim','North Sikkim','Pakyong','Soreng','South Sikkim','West Sikkim'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'tamil-nadu', displayName: 'Tamil Nadu', language: 'ta', priority: 9,
    districts: ['Ariyalur','Chengalpattu','Chennai','Coimbatore','Cuddalore','Dharmapuri','Dindigul','Erode','Kallakurichi','Kancheepuram','Kanniyakumari','Karur','Krishnagiri','Madurai','Mayiladuthurai','Nagapattinam','Namakkal','Nilgiris','Perambalur','Pudukkottai','Ramanathapuram','Ranipet','Salem','Sivaganga','Tenkasi','Thanjavur','Theni','Thoothukudi','Tiruchirappalli','Tirunelveli','Tirupathur','Tiruppur','Tiruvallur','Tiruvannamalai','Tiruvarur','Vellore','Viluppuram','Virudhunagar'],
    rssFeeds: [ th('tamil-nadu','Tamil Nadu'), thCity('chennai','Chennai'), ie('chennai','Chennai'), n18('tamilnadu','Tamil Nadu'), ...NATIONAL ],
  },
  {
    state: 'telangana', displayName: 'Telangana', language: 'te', priority: 9,
    districts: ['Adilabad','Bhadradri Kothagudem','Hanumakonda','Hyderabad','Jagtial','Jangaon','Jayashankar Bhupalpally','Jogulamba Gadwal','Kamareddy','Karimnagar','Khammam','Komaram Bheem Asifabad','Mahabubabad','Mahabubnagar','Mancherial','Medak','Medchal-Malkajgiri','Mulugu','Nagarkurnool','Nalgonda','Narayanpet','Nirmal','Nizamabad','Peddapalli','Rajanna Sircilla','Rangareddy','Sangareddy','Siddipet','Suryapet','Vikarabad','Wanaparthy','Warangal','Yadadri Bhuvanagiri'],
    rssFeeds: [ th('telangana','Telangana'), thCity('Hyderabad','Hyderabad'), ie('hyderabad','Hyderabad'), n18('telangana','Telangana'), ...NATIONAL ],
  },
  {
    state: 'tripura', displayName: 'Tripura', language: 'bn', priority: 5,
    districts: ['Dhalai','Gomati','Khowai','North Tripura','Sepahijala','South Tripura','Unakoti','West Tripura'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'uttar-pradesh', displayName: 'Uttar Pradesh', language: 'hi', priority: 9,
    districts: ['Agra','Aligarh','Ambedkar Nagar','Amethi','Amroha','Auraiya','Ayodhya','Azamgarh','Baghpat','Bahraich','Ballia','Balrampur','Banda','Barabanki','Bareilly','Basti','Bhadohi','Bijnor','Budaun','Bulandshahr','Chandauli','Chitrakoot','Deoria','Etah','Etawah','Farrukhabad','Fatehpur','Firozabad','Gautam Buddha Nagar','Ghaziabad','Ghazipur','Gonda','Gorakhpur','Hamirpur','Hapur','Hardoi','Hathras','Jalaun','Jaunpur','Jhansi','Kannauj','Kanpur Dehat','Kanpur Nagar','Kasganj','Kaushambi','Kheri','Kushinagar','Lalitpur','Lucknow','Maharajganj','Mahoba','Mainpuri','Mathura','Mau','Meerut','Mirzapur','Moradabad','Muzaffarnagar','Pilibhit','Pratapgarh','Prayagraj','Raebareli','Rampur','Saharanpur','Sambhal','Sant Kabir Nagar','Shahjahanpur','Shamli','Shravasti','Siddharthnagar','Sitapur','Sonbhadra','Sultanpur','Unnao','Varanasi'],
    rssFeeds: [ n18('uttar-pradesh','Uttar Pradesh'), ...NATIONAL ],
  },
  {
    state: 'uttarakhand', displayName: 'Uttarakhand', language: 'hi', priority: 6,
    districts: ['Almora','Bageshwar','Chamoli','Champawat','Dehradun','Haridwar','Nainital','Pauri Garhwal','Pithoragarh','Rudraprayag','Tehri Garhwal','Udham Singh Nagar','Uttarkashi'],
    rssFeeds: [ n18('uttarakhand','Uttarakhand'), ...NATIONAL ],
  },
  {
    state: 'west-bengal', displayName: 'West Bengal', language: 'bn', priority: 9,
    districts: ['Alipurduar','Bankura','Birbhum','Cooch Behar','Dakshin Dinajpur','Darjeeling','Hooghly','Howrah','Jalpaiguri','Jhargram','Kalimpong','Kolkata','Malda','Murshidabad','Nadia','North 24 Parganas','Paschim Bardhaman','Paschim Medinipur','Purba Bardhaman','Purba Medinipur','Purulia','South 24 Parganas','Uttar Dinajpur'],
    rssFeeds: [ thCity('kolkata','Kolkata'), ie('kolkata','Kolkata'), toi('-2128830821','Kolkata'), n18('west-bengal','West Bengal'), ...NATIONAL ],
  },
  // === 8 UNION TERRITORIES ===
  {
    state: 'andaman-nicobar', displayName: 'Andaman and Nicobar Islands', language: 'en', priority: 4,
    districts: ['Nicobar','North and Middle Andaman','South Andaman'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'chandigarh', displayName: 'Chandigarh', language: 'en', priority: 6,
    districts: ['Chandigarh'],
    rssFeeds: [ ie('chandigarh','Chandigarh'), ...NATIONAL ],
  },
  {
    state: 'dadra-nagar-haveli-daman-diu', displayName: 'Dadra and Nagar Haveli and Daman and Diu', language: 'en', priority: 4,
    districts: ['Dadra and Nagar Haveli','Daman','Diu'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'delhi', displayName: 'Delhi', language: 'hi', priority: 10,
    districts: ['Central Delhi','East Delhi','New Delhi','North Delhi','North East Delhi','North West Delhi','Shahdara','South Delhi','South East Delhi','South West Delhi','West Delhi'],
    rssFeeds: [ thCity('Delhi','Delhi'), ie('delhi','Delhi'), toi('-2128839596','Delhi'), n18('delhi','Delhi'), ...NATIONAL ],
  },
  {
    state: 'jammu-kashmir', displayName: 'Jammu and Kashmir', language: 'ur', priority: 7,
    districts: ['Anantnag','Bandipora','Baramulla','Budgam','Doda','Ganderbal','Jammu','Kathua','Kishtwar','Kulgam','Kupwara','Poonch','Pulwama','Rajouri','Ramban','Reasi','Samba','Shopian','Srinagar','Udhampur'],
    rssFeeds: [ n18('jammu-and-kashmir','Jammu & Kashmir'), ...NATIONAL ],
  },
  {
    state: 'ladakh', displayName: 'Ladakh', language: 'en', priority: 5,
    districts: ['Kargil','Leh'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'lakshadweep', displayName: 'Lakshadweep', language: 'ml', priority: 4,
    districts: ['Lakshadweep'],
    rssFeeds: NATIONAL,
  },
  {
    state: 'puducherry', displayName: 'Puducherry', language: 'ta', priority: 5,
    districts: ['Karaikal','Mahe','Puducherry','Yanam'],
    rssFeeds: NATIONAL,
  },
];

async function main() {
  const __dirname = dirname(fileURLToPath(import.meta.url));
  const dir = join(__dirname, '..', 'states');
  await mkdir(dir, { recursive: true });
  for (const s of states) {
    const out = { ...s, trustedWebsites: [], governmentWebsites: [] };
    await writeFile(join(dir, `${s.state}.json`), JSON.stringify(out, null, 2));
    // eslint-disable-next-line no-console
    console.log(`wrote ${s.state}.json (${s.rssFeeds.length} feeds, ${s.districts.length} districts)`);
  }
  // eslint-disable-next-line no-console
  console.log(`\nTotal: ${states.length} state/UT configs written to ${dir}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
