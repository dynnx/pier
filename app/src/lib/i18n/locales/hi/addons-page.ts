// The Add-ons page: every type in one list, and the one window that adds them.
const addonsPage: Record<string, string> = {
  "Add a link": "लिंक जोड़ें",
  "Add an add-on": "ऐडऑन जोड़ें",
  "Add-ons in it": "इसमें शामिल ऐडऑन",
  "Change the order of Stremio add-ons": "Stremio ऐडऑन का क्रम बदलें",
  "From the lists you added": "आपकी जोड़ी गई सूचियों से",
  "Pier doesn't know what this is. It needs the link of an add-on, or of a list of add-ons.":
    "Pier को नहीं पता कि यह क्या है। उसे किसी ऐडऑन या ऐडऑन की सूची का लिंक चाहिए।",
  "If you have a link to one, add it here.": "अगर आपके पास किसी का लिंक है, तो उसे यहाँ जोड़ें।",
  "Movies and TV": "फ़िल्में और टीवी",
  "Nothing else to add here": "यहाँ जोड़ने के लिए और कुछ नहीं है",
  "Paste a link first.": "पहले कोई लिंक पेस्ट करें।",
  "Paste the link of any add-on or list. Pier works out what it is.":
    "किसी भी ऐडऑन या सूची का लिंक पेस्ट करें। Pier खुद पहचान लेता है कि वह क्या है।",
  "Pick a video site": "वीडियो साइट चुनें",
  Picks: "चुनिंदा",
  "Press again to remove": "हटाने के लिए फिर से दबाएँ",
  "Reading the list…": "सूची पढ़ी जा रही है…",
  "Show adult add-ons": "वयस्क ऐडऑन दिखाएँ",
  "That is a Mihon or Tachiyomi list. Pier can't run those.":
    "यह Mihon या Tachiyomi की सूची है। Pier इन्हें नहीं चला सकता।",
  "That is a Paperback list. Pier can't run those.":
    "यह Paperback की सूची है। Pier इन्हें नहीं चला सकता।",
  "That link did not answer. Check it, or try again later.":
    "उस लिंक से जवाब नहीं मिला। उसे जाँचें या बाद में फिर कोशिश करें।",
  "That link opens another app. Copy the https link of the add-on instead.":
    "वह लिंक किसी और ऐप को खोलता है। उसकी जगह ऐडऑन का https लिंक कॉपी करें।",
  "There is nothing in this list to add": "इस सूची में जोड़ने लायक कुछ नहीं है",
  "What it does": "यह क्या करता है",
  "You pick what to install from it next.": "इसके बाद आप चुनते हैं कि इसमें से क्या इंस्टॉल करना है।",
  "{kind} add-ons need the Pier app or Pier Server to run.":
    "{kind} ऐडऑन चलाने के लिए Pier ऐप या Pier Server चाहिए।",
  "{names} and {count} more": "{names} और {count} अन्य",
  "{name} settings": "{name} की सेटिंग",
  "Stremio add-ons": "Stremio ऐडऑन",
  "TV shows": "टीवी शो",
  "Asian drama": "एशियाई ड्रामा",
  Bollywood: "बॉलीवुड",
  "Debrid support": "Debrid समर्थन",
  "HTTP streams": "HTTP स्ट्रीम",
  Misc: "विविध",
  Radios: "रेडियो",
  "This list has {count} add-ons for the Seanime app itself. None of them is an anime or manga source, so Pier has nothing to install.":
    "इस सूची में {count} ऐडऑन खुद Seanime ऐप के लिए हैं। इनमें से कोई भी एनीमे या मंगा का स्रोत नहीं है, इसलिए Pier के पास इंस्टॉल करने के लिए कुछ नहीं है।",
  "This add-on is for the Seanime app itself. It is not an anime or manga source, so Pier has nothing to install.":
    "यह ऐडऑन खुद Seanime ऐप के लिए है। यह एनीमे या मंगा का स्रोत नहीं है, इसलिए Pier के पास इंस्टॉल करने के लिए कुछ नहीं है।",
  "Pier can't run any of the {count} add-ons in this list, so there is nothing to install.":
    "Pier इस सूची के {count} ऐडऑन में से कोई भी नहीं चला सकता, इसलिए इंस्टॉल करने के लिए कुछ नहीं है।",
  "Pier can't run this add-on, so there is nothing to install.":
    "Pier यह ऐडऑन नहीं चला सकता, इसलिए इंस्टॉल करने के लिए कुछ नहीं है।",
  "Plugins: {count}": "प्लगइन: {count}",
  "Custom sources: {count}": "कस्टम स्रोत: {count}",
  "Others: {count}": "अन्य: {count}",
  "Pier can use {count} of the {total} add-ons in this list.":
    "Pier इस सूची के {total} में से {count} ऐडऑन इस्तेमाल कर सकता है।",
  "Works with": "इनके साथ काम करता है",
  "Update everything": "सब कुछ अपडेट करें",
  "Add all {count}": "सभी {count} जोड़ें",
  "Update {count}": "{count} अपडेट करें",
  "{done} of {count} added": "{count} में से {done} जोड़े गए",
  "Pier asks them in your order when you look for something to watch.":
    "जब आप देखने के लिए कुछ खोजते हैं, तो Pier इनसे आपके क्रम में पूछता है।",
  "Stars": "सितारे",
  "Made for": "किसके लिए बना",
  "Needs": "ज़रूरी",
  "Show its list": "इसकी सूची दिखाएँ",
  "Copy the link of its list": "इसकी सूची का लिंक कॉपी करें",
  "From {site}’s own app": "{site} के अपने ऐप से",
  "Some of its books": "इसकी कुछ किताबें",
  "{site} has nothing to do with this add-on.": "{site} का इस ऐड-ऑन से कोई संबंध नहीं है।",
  "Set up on its own page": "इसके अपने पेज पर सेट करें",
  "{name}, from your lists.": "{name}, आपकी सूचियों से।",
  "Its add-ons": "इसके ऐड-ऑन",
  "Browse its add-ons": "इसके ऐड-ऑन देखें",
  "Last checked": "पिछली जाँच",
};

export default addonsPage;
