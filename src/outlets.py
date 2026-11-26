"""Curated outlet set.

Chosen by hand from two surveys of feeds and robots.txt (evidence/
outlet-survey-2026-11-17.csv and outlet-survey-native-2026-11-17.csv), under
the decisions recorded in scope-decisions.md on 2026-11-26:

  - Every surveyed outlet with a working, current feed whose robots.txt allows
    its article pages is collected.
  - `text` is "summary" for any outlet that blocks AI crawlers by name: the
    headline and feed summary are stored, the article page is not fetched.
    This holds until the ethics question is settled, and applies to outlets
    old and new alike. Outlets that name no AI crawler are "full".
  - Each language edition is its own outlet; `publisher` ties editions of the
    same publisher together (aljazeera and aljazeera_ar).
  - `perspective` is a PROVISIONAL grouping. How outlets should be grouped is
    an open methodological question; do not read these labels as findings.
  - `funding` is None where it has not been checked against a published
    source. It is not to be filled in from memory.

Not collected, and why: Reuters (refuses all unlisted bots, no public feed);
AP and Al Arabiya (feeds return 403); Times of Israel (its robots.txt
disallows the feed itself); Folha and The Japan Times (article permission
could not be established); Xinhua (its feed is dead, its English site serves no
robots.txt, and its Chinese index page is built by script, so there is nothing
a plain request can read within the rules).

Arab News and both Haaretz editions are inactive: their feeds answer the
project's bot with HTTP 403 (they opened for a browser identity in the survey).
A refusal is respected, not worked around.

Global Times and People's Daily have no working feed and are read from their
section index pages instead (`kind='index'`), which their robots.txt allows.
"""

OUTLETS = [
    # Western
    dict(slug='bbc', name='BBC News', country='United Kingdom', perspective='Western',
         funding='public', language='en', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/news/world/rss.xml'),
    dict(slug='guardian', name='The Guardian', country='United Kingdom', perspective='Western',
         funding='trust', language='en', text='summary', publisher='guardian', ai_blocked=9, active=True,
         feed_url='https://www.theguardian.com/world/rss'),
    dict(slug='dw', name='Deutsche Welle', country='Germany', perspective='Western',
         funding='state', language='en', text='summary', publisher='dw', ai_blocked=17, active=True,
         feed_url='https://rss.dw.com/rdf/rss-en-world'),
    dict(slug='france24', name='France 24', country='France', perspective='Western',
         funding='state', language='en', text='summary', publisher='france24', ai_blocked=11, active=True,
         feed_url='https://www.france24.com/en/rss'),
    # Arabic
    dict(slug='aljazeera', name='Al Jazeera', country='Qatar', perspective='Arabic',
         funding='state', language='en', text='summary', publisher='aljazeera', ai_blocked=7, active=True,
         feed_url='https://www.aljazeera.com/xml/rss/all.xml'),
    # Indian
    dict(slug='thehindu', name='The Hindu', country='India', perspective='Indian',
         funding='private', language='en', text='summary', publisher='thehindu', ai_blocked=10, active=True,
         feed_url='https://www.thehindu.com/news/international/feeder/default.rss'),
    dict(slug='indianexpress', name='Indian Express', country='India', perspective='Indian',
         funding='private', language='en', text='summary', publisher='indianexpress', ai_blocked=11, active=True,
         feed_url='https://indianexpress.com/section/world/feed/'),
    dict(slug='toi', name='Times of India', country='India', perspective='Indian',
         funding='private', language='en', text='summary', publisher='toi', ai_blocked=1, active=True,
         feed_url='https://timesofindia.indiatimes.com/rssfeeds/296589292.cms'),
    # South Asian
    dict(slug='dawn', name='Dawn', country='Pakistan', perspective='South Asian',
         funding='private', language='en', text='summary', publisher='dawn', ai_blocked=14, active=True,
         feed_url='https://www.dawn.com/feeds/world'),
    # Russian
    dict(slug='rt', name='RT', country='Russia', perspective='Russian',
         funding='state', language='en', text='full', publisher='rt', ai_blocked=0, active=True,
         feed_url='https://www.rt.com/rss/news/'),
    dict(slug='tass', name='TASS', country='Russia', perspective='Russian',
         funding='state', language='en', text='full', publisher='tass', ai_blocked=0, active=True,
         feed_url='https://tass.com/rss/v2.xml'),
    # Chinese
    dict(slug='xinhua', name='Xinhua', country='China', perspective='Chinese',
         funding='state', language='en', text='full', publisher='xinhua', ai_blocked=0, active=False,
         feed_url='https://english.news.cn/rss/worldrss.xml'),
    dict(slug='cgtn', name='CGTN', country='China', perspective='Chinese',
         funding='state', language='en', text='full', publisher='cgtn', ai_blocked=0, active=True,
         feed_url='https://www.cgtn.com/subscribe/rss/section/world.xml'),
    # No working feed: read from the section index page. Both sites' robots.txt
    # allow it. `links` picks the article addresses out of that page.
    dict(slug='globaltimes', name='Global Times', country='China', perspective='Chinese',
         funding='state', language='en', text='full', publisher='globaltimes', ai_blocked=0, active=True,
         kind='index', feed_url='https://www.globaltimes.cn/world/index.html',
         links=r'https://www\.globaltimes\.cn/page/20\d{4}/\d+\.shtml'),
    dict(slug='peoplesdaily', name="People's Daily Online", country='China', perspective='Chinese',
         funding=None, language='en', text='full', publisher='peoplesdaily', ai_blocked=None, active=True,
         kind='index', feed_url='http://en.people.cn/90777/index.html',
         links=r'http://en\.people\.cn/n3/20\d\d/\d{4}/c\d+-\d+\.html'),
    # African
    dict(slug='africanews', name='Africanews', country='Republic of Congo / France', perspective='African',
         funding=None, language='en', text='full', publisher='africanews', ai_blocked=0, active=True,
         feed_url='https://www.africanews.com/feed/rss'),
    dict(slug='allafrica', name='AllAfrica', country='Pan-African (US/Mauritius-based aggregator)', perspective='African',
         funding=None, language='en', text='full', publisher='allafrica', ai_blocked=0, active=True,
         feed_url='https://allafrica.com/tools/headlines/rdf/africa/headlines.rdf'),
    dict(slug='dailymaverick', name='Daily Maverick', country='South Africa', perspective='African',
         funding=None, language='en', text='full', publisher='dailymaverick', ai_blocked=0, active=True,
         feed_url='https://www.dailymaverick.co.za/dmrss/'),
    dict(slug='mailguardian', name='Mail & Guardian', country='South Africa', perspective='African',
         funding=None, language='en', text='full', publisher='mailguardian', ai_blocked=0, active=True,
         feed_url='https://mg.co.za/rss/'),
    dict(slug='premiumtimes', name='Premium Times', country='Nigeria', perspective='African',
         funding=None, language='en', text='full', publisher='premiumtimes', ai_blocked=0, active=True,
         feed_url='https://www.premiumtimesng.com/category/foreign/feed'),
    # Arabic
    dict(slug='aawsat_ar', name='Asharq Al-Awsat (Arabic)', country='Saudi Arabia / UK', perspective='Arabic',
         funding=None, language='ar', text='full', publisher='aawsat', ai_blocked=0, active=True,
         feed_url='https://aawsat.com/feed'),
    dict(slug='aljazeera_ar', name='Al Jazeera (Arabic)', country='Qatar', perspective='Arabic',
         funding=None, language='ar', text='summary', publisher='aljazeera', ai_blocked=7, active=True,
         feed_url='https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9'),
    dict(slug='skynewsarabia', name='Sky News Arabia', country='UAE', perspective='Arabic',
         funding=None, language='ar', text='full', publisher='skynewsarabia', ai_blocked=0, active=True,
         feed_url='https://www.skynewsarabia.com/rss.xml'),
    dict(slug='aawsat', name='Asharq Al-Awsat (English)', country='Saudi Arabia / UK', perspective='Arabic',
         funding=None, language='en', text='full', publisher='aawsat', ai_blocked=0, active=True,
         feed_url='https://english.aawsat.com/feed'),
    dict(slug='almonitor', name='Al-Monitor', country='United States', perspective='Arabic',
         funding=None, language='en', text='full', publisher='almonitor', ai_blocked=0, active=True,
         feed_url='https://www.al-monitor.com/rss'),
    dict(slug='arabnews', name='Arab News', country='Saudi Arabia', perspective='Arabic',
         funding=None, language='en', text='full', publisher='arabnews', ai_blocked=0, active=False,
         feed_url='https://www.arabnews.com/rss.xml'),
    dict(slug='middleeasteye', name='Middle East Eye', country='United Kingdom', perspective='Arabic',
         funding=None, language='en', text='full', publisher='middleeasteye', ai_blocked=0, active=True,
         feed_url='https://www.middleeasteye.net/rss'),
    # East and Southeast Asian
    dict(slug='bangkokpost', name='Bangkok Post', country='Thailand', perspective='East and Southeast Asian',
         funding=None, language='en', text='full', publisher='bangkokpost', ai_blocked=0, active=True,
         feed_url='https://www.bangkokpost.com/rss/data/world.xml'),
    dict(slug='cna', name='Channel News Asia', country='Singapore', perspective='East and Southeast Asian',
         funding=None, language='en', text='full', publisher='cna', ai_blocked=0, active=True,
         feed_url='https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311'),
    dict(slug='koreaherald', name='The Korea Herald', country='South Korea', perspective='East and Southeast Asian',
         funding=None, language='en', text='full', publisher='koreaherald', ai_blocked=0, active=True,
         feed_url='https://www.koreaherald.com/rss/newsAll'),
    dict(slug='scmp', name='South China Morning Post', country='Hong Kong', perspective='East and Southeast Asian',
         funding=None, language='en', text='full', publisher='scmp', ai_blocked=0, active=True,
         feed_url='https://www.scmp.com/rss/5/feed'),
    dict(slug='straitstimes', name='The Straits Times', country='Singapore', perspective='East and Southeast Asian',
         funding=None, language='en', text='summary', publisher='straitstimes', ai_blocked=1, active=True,
         feed_url='https://www.straitstimes.com/news/world/rss.xml'),
    dict(slug='yonhap', name='Yonhap (English)', country='South Korea', perspective='East and Southeast Asian',
         funding=None, language='en', text='summary', publisher='yonhap', ai_blocked=17, active=True,
         feed_url='https://en.yna.co.kr/RSS/news.xml'),
    # Indian
    dict(slug='aajtak', name='Aaj Tak', country='India', perspective='Indian',
         funding=None, language='hi', text='full', publisher='aajtak', ai_blocked=0, active=True,
         feed_url='https://www.aajtak.in/rssfeeds/?id=home'),
    dict(slug='bhaskar', name='Dainik Bhaskar', country='India', perspective='Indian',
         funding=None, language='hi', text='summary', publisher='bhaskar', ai_blocked=14, active=True,
         feed_url='https://www.bhaskar.com/rss-v1--category-1125.xml'),
    dict(slug='ndtv_hi', name='NDTV India (Hindi)', country='India', perspective='Indian',
         funding=None, language='hi', text='full', publisher='ndtv_hi', ai_blocked=0, active=True,
         feed_url='https://feeds.feedburner.com/ndtvkhabar-latest'),
    # Iranian
    dict(slug='tehrantimes', name='Tehran Times', country='Iran', perspective='Iranian',
         funding=None, language='en', text='full', publisher='tehrantimes', ai_blocked=0, active=True,
         feed_url='https://www.tehrantimes.com/rss'),
    dict(slug='irna', name='IRNA (Persian)', country='Iran', perspective='Iranian',
         funding=None, language='fa', text='full', publisher='irna', ai_blocked=0, active=True,
         feed_url='https://www.irna.ir/rss'),
    dict(slug='tasnim', name='Tasnim (Persian)', country='Iran', perspective='Iranian',
         funding=None, language='fa', text='full', publisher='tasnim', ai_blocked=0, active=True,
         feed_url='https://www.tasnimnews.ir/fa/rss/feed/0/0/8/0/AllStories'),
    # Israeli
    dict(slug='haaretz', name='Haaretz (English)', country='Israel', perspective='Israeli',
         funding=None, language='en', text='summary', publisher='haaretz', ai_blocked=16, active=False,
         feed_url='https://www.haaretz.com/srv/haaretz-latest-headlines'),
    dict(slug='jpost', name='Jerusalem Post', country='Israel', perspective='Israeli',
         funding=None, language='en', text='full', publisher='jpost', ai_blocked=0, active=True,
         feed_url='https://www.jpost.com/rss/rssfeedsinternational'),
    dict(slug='haaretz_he', name='Haaretz (Hebrew)', country='Israel', perspective='Israeli',
         funding=None, language='he', text='summary', publisher='haaretz', ai_blocked=16, active=False,
         feed_url='https://www.haaretz.co.il/srv/rss---feedly'),
    dict(slug='ynet', name='Ynet', country='Israel', perspective='Israeli',
         funding=None, language='he', text='full', publisher='ynet', ai_blocked=0, active=True,
         feed_url='https://www.ynet.co.il/Integration/StoryRss192.xml'),
    # Latin American
    dict(slug='agenciabrasil', name='Agência Brasil (English)', country='Brazil', perspective='Latin American',
         funding=None, language='en', text='full', publisher='agenciabrasil', ai_blocked=0, active=True,
         feed_url='https://agenciabrasil.ebc.com.br/en/rss/internacional/feed.xml'),
    dict(slug='batimes', name='Buenos Aires Times', country='Argentina', perspective='Latin American',
         funding=None, language='en', text='full', publisher='batimes', ai_blocked=0, active=True,
         feed_url='https://www.batimes.com.ar/feed'),
    dict(slug='mercopress', name='MercoPress', country='Uruguay', perspective='Latin American',
         funding=None, language='en', text='full', publisher='mercopress', ai_blocked=0, active=True,
         feed_url='https://en.mercopress.com/rss'),
    # Russian
    dict(slug='rt_ar', name='RT Arabic', country='Russia', perspective='Russian',
         funding=None, language='ar', text='full', publisher='rt', ai_blocked=0, active=True,
         feed_url='https://arabic.rt.com/rss/world/'),
    dict(slug='interfax', name='Interfax', country='Russia', perspective='Russian',
         funding=None, language='ru', text='full', publisher='interfax', ai_blocked=0, active=True,
         feed_url='https://www.interfax.ru/rss.asp'),
    dict(slug='kommersant', name='Kommersant', country='Russia', perspective='Russian',
         funding=None, language='ru', text='full', publisher='kommersant', ai_blocked=0, active=True,
         feed_url='https://www.kommersant.ru/RSS/section-world.xml'),
    dict(slug='ria', name='RIA Novosti', country='Russia', perspective='Russian',
         funding=None, language='ru', text='full', publisher='ria', ai_blocked=0, active=True,
         feed_url='https://ria.ru/export/rss2/archive/index.xml'),
    dict(slug='rt_ru', name='RT (Russian)', country='Russia', perspective='Russian',
         funding=None, language='ru', text='full', publisher='rt', ai_blocked=0, active=True,
         feed_url='https://russian.rt.com/rss'),
    dict(slug='tass_ru', name='TASS (Russian)', country='Russia', perspective='Russian',
         funding=None, language='ru', text='full', publisher='tass', ai_blocked=0, active=True,
         feed_url='https://tass.ru/rss/v2.xml'),
    # Russian independent
    dict(slug='meduza', name='Meduza (English)', country='Latvia (Russian exile)', perspective='Russian independent',
         funding=None, language='en', text='full', publisher='meduza', ai_blocked=0, active=True,
         feed_url='https://meduza.io/rss/en/all'),
    dict(slug='moscowtimes', name='The Moscow Times', country='Netherlands (Russian exile)', perspective='Russian independent',
         funding=None, language='en', text='full', publisher='moscowtimes', ai_blocked=0, active=True,
         feed_url='https://www.themoscowtimes.com/rss/news'),
    dict(slug='meduza_ru', name='Meduza (Russian)', country='Latvia (Russian exile)', perspective='Russian independent',
         funding=None, language='ru', text='full', publisher='meduza', ai_blocked=0, active=True,
         feed_url='https://meduza.io/rss/all'),
    dict(slug='novayagazeta_eu', name='Novaya Gazeta Europe', country='Latvia (Russian exile)', perspective='Russian independent',
         funding=None, language='ru', text='full', publisher='novayagazeta_eu', ai_blocked=0, active=True,
         feed_url='https://novayagazeta.eu/feed/rss'),
    # South Asian
    dict(slug='dailymirror', name='Daily Mirror', country='Sri Lanka', perspective='South Asian',
         funding=None, language='en', text='full', publisher='dailymirror', ai_blocked=0, active=True,
         feed_url='https://www.dailymirror.lk/rss/latest_news/155'),
    dict(slug='dailystar', name='The Daily Star', country='Bangladesh', perspective='South Asian',
         funding=None, language='en', text='full', publisher='dailystar', ai_blocked=0, active=True,
         feed_url='https://www.thedailystar.net/news/world/rss.xml'),
    dict(slug='island', name='The Island', country='Sri Lanka', perspective='South Asian',
         funding=None, language='en', text='summary', publisher='island', ai_blocked=12, active=True,
         feed_url='https://island.lk/feed/'),
    # Turkish
    dict(slug='anadolu', name='Anadolu Agency (English)', country='Turkey', perspective='Turkish',
         funding=None, language='en', text='full', publisher='anadolu', ai_blocked=0, active=True,
         feed_url='https://www.aa.com.tr/en/rss/default?cat=world'),
    dict(slug='trtworld', name='TRT World', country='Turkey', perspective='Turkish',
         funding=None, language='en', text='full', publisher='trtworld', ai_blocked=0, active=True,
         feed_url='https://www.trtworld.com/feed/rss.xml'),
    dict(slug='anadolu_tr', name='Anadolu Agency (Turkish)', country='Turkey', perspective='Turkish',
         funding=None, language='tr', text='full', publisher='anadolu', ai_blocked=0, active=True,
         feed_url='https://www.aa.com.tr/tr/rss/default?cat=dunya'),
    dict(slug='cumhuriyet', name='Cumhuriyet', country='Turkey', perspective='Turkish',
         funding=None, language='tr', text='summary', publisher='cumhuriyet', ai_blocked=9, active=True,
         feed_url='https://www.cumhuriyet.com.tr/rss/dunya'),
    dict(slug='hurriyet', name='Hürriyet', country='Turkey', perspective='Turkish',
         funding=None, language='tr', text='summary', publisher='hurriyet', ai_blocked=6, active=True,
         feed_url='https://www.hurriyet.com.tr/rss/dunya'),
    dict(slug='sozcu', name='Sözcü', country='Turkey', perspective='Turkish',
         funding=None, language='tr', text='full', publisher='sozcu', ai_blocked=0, active=True,
         feed_url='https://www.sozcu.com.tr/feeds-rss-category-dunya'),
    # Ukrainian
    dict(slug='kyivindependent', name='Kyiv Independent', country='Ukraine', perspective='Ukrainian',
         funding=None, language='en', text='full', publisher='kyivindependent', ai_blocked=0, active=True,
         feed_url='https://kyivindependent.com/news-archive/rss/'),
    dict(slug='ukrinform', name='Ukrinform (English)', country='Ukraine', perspective='Ukrainian',
         funding=None, language='en', text='full', publisher='ukrinform', ai_blocked=0, active=True,
         feed_url='https://www.ukrinform.net/rss/block-lastnews'),
    dict(slug='pravda_ua', name='Ukrainska Pravda', country='Ukraine', perspective='Ukrainian',
         funding=None, language='uk', text='full', publisher='pravda_ua', ai_blocked=0, active=True,
         feed_url='https://www.pravda.com.ua/rss/view_news/'),
    dict(slug='ukrinform_uk', name='Ukrinform (Ukrainian)', country='Ukraine', perspective='Ukrainian',
         funding=None, language='uk', text='full', publisher='ukrinform', ai_blocked=0, active=True,
         feed_url='https://www.ukrinform.ua/rss/rubric-world'),
    # Western
    dict(slug='bbc_ar', name='BBC News Arabic', country='United Kingdom', perspective='Western',
         funding=None, language='ar', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/arabic/rss.xml'),
    dict(slug='nytimes', name='New York Times', country='United States', perspective='Western',
         funding=None, language='en', text='summary', publisher='nytimes', ai_blocked=15, active=True,
         feed_url='https://rss.nytimes.com/services/xml/rss/nyt/World.xml'),
    dict(slug='bbc_fa', name='BBC News Persian', country='United Kingdom', perspective='Western',
         funding=None, language='fa', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/persian/rss.xml'),
    dict(slug='bbc_hi', name='BBC News Hindi', country='United Kingdom', perspective='Western',
         funding=None, language='hi', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/hindi/rss.xml'),
    dict(slug='bbc_ru', name='BBC News Russian', country='United Kingdom', perspective='Western',
         funding=None, language='ru', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/russian/rss.xml'),
    dict(slug='bbc_zh', name='BBC News Chinese', country='United Kingdom', perspective='Western',
         funding=None, language='zh', text='summary', publisher='bbc', ai_blocked=15, active=True,
         feed_url='https://feeds.bbci.co.uk/zhongwen/simp/rss.xml'),
]
