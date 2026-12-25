# Video guide script: chapters -> steps (spoken line, on-screen actions). English, demo data only.
# Actions, done in order while the line is spoken (record.py):
#   ("goto", route)          open a screen                    ("tap", target)          tap ring, then a real click
#   ("scroll", target|px)    ease the target to the top       ("type", label, text)    letter by letter
#   ("set", label, value)    choose in a drop-down            ("glow", target)         outline it for a moment
#   ("zoom", target, secs)   bring it close, then back        ("wait", secs)           ("back",) the phone's back gesture
#   ("send", text)           a Chatbot message                ("done",)                leave the box, keyboard away
# Target: "text:Exact", "/regex/" after text:, "label:Aria", "css:selector", "button:Name"; add " >> nth=0" to pick one.
FAB = "#/fabric/f_crepe"

CHAPTERS = [
    {"title": "What the app does", "topics": ["start"], "steps": [
        ("This is the Fabric Database. It keeps every fabric and yarn of Hanuman Group in one place, and works out what each fabric earns.",
         [("goto", "#/fabrics"), ("wait", 3.2), ("goto", "#/yarns"), ("wait", 1.6), ("goto", "#/fabric/f_geo"), ("wait", 0.4), ("glow", "css:.heroes", 1.8)]),
        ("The prices in this video are samples, not real rates.", [("goto", "#/fabrics"), ("wait", 0.2), ("glow", "css:.banner", 2)]),
        ("One rule holds on every screen. The dark green panel is the answer. White is what you read or type. Amber needs your attention.",
         [("goto", "#/fabric/f_geo"), ("wait", 1.4), ("glow", "css:.answer"), ("wait", 0.6), ("glow", "css:#sec-units .tw"), ("glow", "css:.fixes")]),
        ("Five tabs at the bottom take you everywhere: Fabrics, Yarns, Units, Planner and Chatbot.",
         [("glow", "css:.tabbar")]),
    ]},
    {"title": "Find a fabric", "topics": ["find", "ranking", "search"], "steps": [
        ("Fabrics starts with the quality that earns the most. The large figure is rupees per pick, after VATAV. The sale rate is right below it.",
         [("goto", "#/fabrics"), ("wait", 2.6), ("zoom", "css:.frow >> nth=0", 5)]),
        ("The small green line is its profit per pick, and the unit that profit is for.", [("zoom", "css:.frow .pr >> nth=0", 3)]),
        ("Type part of a name or a yarn to search.", [("type", "Quality or yarn", "crepe")]),
        ("Choose a unit to see only its fabrics. Filters, RFD and Dobby narrow the list further.",
         [("clear", "Quality or yarn"), ("done",), ("set", "Unit", "u_2"), ("wait", 1), ("tap", "button:RFD"), ("wait", 0.9), ("tap", "button:RFD"), ("set", "Unit", "all")]),
        ("Rank shows the same fabrics, best first, with how far each one is below the best.",
         [("chips", 0), ("tap", "button:Rank"), ("wait", 0.6), ("zoom", "css:.rank li >> nth=1", 2.6), ("tap", "button:List")]),
    ]},
    {"title": "Read a fabric page", "topics": ["fabric"], "steps": [
        ("Tap a fabric to open it. Realisation per pick and the sale rate are side by side. Under them are the profit, and what one loom earns a day.",
         [("goto", "#/fabrics"), ("tap", "text:Georgette 60 (RFD)"), ("wait", 1.2), ("zoom", "css:.heroes", 3.6)]),
        ("The bar shows where each rupee of the sale rate goes: yarn, finishing, VATAV, and what is left as realisation.",
         [("zoom", "css:.split", 5)]),
        ("Anything missing or old is listed under things to fix. The button fixes it right there.",
         [("glow", "css:.fixes"), ("tap", "button:Set RPM"), ("wait", 1.4), ("back",)]),
        ("What each unit earns compares the units that run this fabric.", [("scroll", "css:#sec-units"), ("glow", "css:#sec-units .tw")]),
        ("Costing shows the cost of one metre. Construction has the ends, pick and reeds. Production is one loom, one day.",
         [("tap", "button:Costing"), ("wait", 1.1), ("tap", "button:Construction"), ("wait", 1.4), ("tap", "button:Production"), ("wait", 0.6)]),
    ]},
    {"title": "Try a rate", "topics": ["temp-sale-rate", "temp-rates", "temp-rpm"], "steps": [
        ("To test a price, open Costing. Tap plus or minus, or type a sale rate. Nothing is saved yet.",
         [("goto", FAB + "/costing"), ("wait", 1.8), ("tap", "label:Raise by 1 rupee"), ("tap", "label:Raise by 1 rupee")]),
        ("The green bar names what you are trying, and shows the change against the master.", [("zoom", "css:.dock", 4)]),
        ("No profit jumps to the sale rate where the profit is zero. Or type the rupees per pick you want, and the sale rate fills itself in.",
         [("tap", "text:/^No profit/"), ("wait", 2.2), ("type", "Target realisation per pick", "0.3"), ("done",)]),
        ("Yarn rates work the same way. Every figure moves at once, on all four tabs.",
         [("scroll", "css:#sec-yarn-rates"), ("tap", "label:Raise 75D Polyester FDY by 5 rupees per kg"), ("wait", 0.4), ("zoom", "css:.dock", 2.4)]),
        ("Save to master lists every change first, then saves it for everyone. Reset puts the master figures back. Leaving the fabric clears them too.",
         [("tap", "css:.dock .btn.lime"), ("wait", 3), ("back",), ("tap", "css:.dock .btn.ghost")]),
    ]},
    {"title": "Outside warping", "topics": ["outside-warping"], "steps": [
        ("When warping is done outside, its cost belongs in the fabric. In Costing, scroll to Outside warping and tap Add charge.",
         [("goto", "#/fabric/f_moss/costing"), ("wait", 1.5), ("scroll", "css:#sec-warping"), ("wait", 0.8), ("tap", "text:Add charge")]),
        ("If you buy ready warp, type what one kilo costs, with yarn and warping together.",
         [("wait", 0.8), ("type", "textbox:Ready warp rate", "158"), ("done",)]),
        ("The app takes off the yarn's own rate. What is left is the warping charge. You see the new rupees per pick before you save.",
         [("zoom", "css:[role=dialog] .list >> nth=1", 6)]),
        ("If the warper bills you for the job only, choose job charge, per kilo of warp or per metre.",
         [("tap", "text:Job charge, per kg of warp"), ("wait", 0.3), ("type", "textbox:Warping charge", "26"), ("done",), ("glow", "text:Job charge, per greige metre", 1.4)]),
        ("Pick the date it starts from, and save. When you warp in-house again, choose Warped in-house.",
         [("glow", "label:Charge from"), ("glow", "button:Save to master"), ("back",)]),
    ]},
    {"title": "Add or change a fabric", "topics": ["edit-fabric"], "steps": [
        ("To add a quality, tap plus. Type its name without the reed space. The app adds that for you.",
         [("goto", "#/fabrics"), ("tap", "label:New fabric"), ("wait", 0.6), ("type", "Quality name", "Satin Crepe"), ("done",)]),
        ("Choose the yarns and their ends. Then fill in the pick, reed space, sale rate and RPM. The buttons at the top jump to each part.",
         [("tap", "css:.jump button >> nth=1"), ("tap", "label:warp yarn"), ("tap", "css:.pick-opt >> nth=4"), ("type", "Ends", "7200"), ("tap", "label:weft yarn"), ("tap", "css:.pick-opt >> nth=6"), ("type", "Warp shortage", "2"), ("type", "Weft shortage", "2"), ("tap", "css:.jump button >> nth=2"), ("type", "Pick", "84"), ("type", "Reed space", "60"), ("done",)]),
        ("The green bar works out the result as you type, and says what is still needed.", [("tap", "css:.jump button >> nth=3"), ("type", "Selling price", "42"), ("done",), ("zoom", "css:.dock", 2.2)]),
        ("To change a fabric, open it and tap the pencil. More details holds what you need less often.",
         [("goto", FAB), ("wait", 0.5), ("tap", "label:Edit"), ("wait", 0.5), ("tap", "css:#s-name summary"), ("wait", 0.5)]),
        ("With no signal, an edit waits on your phone and goes by itself later. If one can't be saved, a strip at the top says so.", []),
    ]},
    {"title": "Quick calculator", "topics": ["calculator"], "steps": [
        ("For a quality that is not in the master, tap the calculator beside the search box.",
         [("goto", "#/fabrics"), ("wait", 1.6), ("tap", "label:Quick calculator")]),
        ("Choose each yarn from the master. For one that is not there, tap Type a new yarn and give its count and rate.",
         [("tap", "label:warp yarn"), ("wait", 0.3), ("tap", "css:.pick-opt >> nth=3"), ("type", "Ends", "6400"), ("done",), ("scroll", "text:Weft"), ("tap", "label:Type weft yarn 1"), ("type", "Count", "80"), ("type", "Rate", "148"), ("done",)]),
        ("Then the pick, reed space and sale rate. The bar shows rupees per pick, and what a loom would earn a day.",
         [("scroll", "text:Size and loom"), ("type", "Pick", "78"), ("type", "Reed space", "58"), ("type", "Loom RPM", "720"), ("type", "Sale rate", "42"), ("done",), ("zoom", "css:.dock", 2.6)]),
        ("If you like the result, Push to master adds it as a new fabric. Until then nothing is saved.",
         [("scroll", "button:Push to master…"), ("glow", "button:Push to master…")]),
    ]},
    {"title": "Yarns and rates to check", "topics": ["yarns", "review-rates"], "steps": [
        ("Yarns shows the count and denier first, then the rate. Twisted yarns sit under the base yarn they are made from.",
         [("goto", "#/yarns"), ("wait", 1.4), ("scroll", 260), ("wait", 0.8), ("zoom", "css:.yg:has(.kid) >> nth=0", 3)]),
        ("Tap a yarn to read its rate, how it has moved, and every fabric that uses it.",
         [("tap", "text:75D Polyester FDY >> nth=0"), ("wait", 1.4), ("scroll", 420), ("wait", 0.8), ("scroll", -900)]),
        ("New rate adds a rate with its date. The old one stays in the history, and every fabric moves with it.",
         [("tap", "button:New rate"), ("type", "New rate", "121"), ("wait", 0.8), ("back",)]),
        ("A rate nobody has checked for 30 days turns amber. Tap Same rate if it still holds, or New rate if it has changed.",
         [("goto", "#/yarns"), ("wait", 0.6), ("tap", "text:/yarn rates to check/"), ("wait", 1), ("tap", "button:Same rate >> nth=0"), ("wait", 1.2)]),
    ]},
    {"title": "Units, spindles and Compare", "topics": ["units", "compare"], "steps": [
        ("Units holds the cost per pick, looms, TFO machines and reeds of each unit. Cost per pick sets the profit of every fabric there.",
         [("goto", "#/units"), ("wait", 1.2), ("tap", "text:Unit 2 >> nth=0"), ("wait", 0.8), ("glow", "css:.answer"), ("scroll", 420)]),
        ("On a fabric's Production tab, you see the spindles one loom needs on each TFO type, for warp and weft.",
         [("goto", "#/fabric/f_geo/production"), ("wait", 0.8), ("scroll", "css:#sec-spindles"), ("zoom", "css:#sec-spindles .tw", 3.6)]),
        ("Compare fabrics puts twisted qualities side by side. The first row is what each one earns for every TFO side it uses.",
         [("tap", "text:Compare fabrics"), ("goto", "#/fabrics/compare?f=f_geo,f_crepe&unit=u_2&width=190&type=tt1"), ("wait", 0.8), ("zoom", "css:.cmp .hl", 4)]),
    ]},
    {"title": "Planner", "topics": ["planner"], "steps": [
        ("The Planner works out one normal day for a unit. The panel shows realisation, profit, looms, and the balance of twisted yarn.",
         [("goto", "#/planner"), ("wait", 1.4), ("zoom", "css:.plan", 5)]),
        ("Add a quality, then set its looms with plus and minus. Tap its row to change the RPM, efficiency or reed.",
         [("scroll", "css:.ptabs"), ("tap", "css:.lr .count button:last-child >> nth=0"), ("tap", "css:.lr .count button:last-child >> nth=0"), ("tap", "css:.ln-b >> nth=0"), ("wait", 1)]),
        ("Things to fix lists what is missing or short, such as a reed you do not have enough of.",
         [("scroll", -2000), ("tap", "css:.fixes summary"), ("wait", 2)]),
        ("The other parts are Reeds against your stock, TFO sides to twist, and kilos of each Yarn a day.",
         [("scroll", "css:.ptabs"), ("tap", "css:.ptabs button >> nth=1"), ("wait", 1.1), ("tap", "css:.ptabs button >> nth=2"), ("wait", 1.1), ("tap", "css:.ptabs button >> nth=3"), ("wait", 0.6)]),
        ("Import fills the plan from a photo of your planning sheet. Save keeps it with its date. Hide the rupees before you show the screen to anyone.",
         [("scroll", -2000), ("glow", "text:Import"), ("glow", "button:Save"), ("tap", "text:₹ shown"), ("wait", 1.4), ("tap", "text:₹ hidden")]),
    ]},
    {"title": "Chatbot", "topics": ["chatbot"], "steps": [
        ("The Chatbot adds or changes fabrics and yarns from plain words, a pasted construction, or a photo.", [("goto", "#/chat"), ("wait", 1)]),
        ("Ask it a question, like the realisation of a fabric. It answers from the master.", [("send", "realisation of Poly Crepe 60"), ("wait", 1)]),
        ("For a change, a card shows exactly what will be written. Nothing is saved until you tap Save.", [("send", "make Poly Crepe 60 pick 74"), ("wait", 2)]),
    ]},
    {"title": "Share, Settings and Guide", "topics": ["share"], "steps": [
        ("To send a fabric, tap the share button. Basic has no rupee figures, so it is safe to send to anyone. Detailed is for your own use.",
         [("goto", FAB), ("wait", 0.8), ("tap", "label:Share"), ("wait", 1.6), ("glow", "css:[role=dialog] .segmented"), ("tap", "button:Detailed"), ("wait", 0.8), ("back",)]),
        ("The three dots on Fabrics hold search, Compare, this video, the guide and your settings.",
         [("goto", "#/fabrics"), ("tap", "label:More: search, settings, compare, export"), ("wait", 1.4), ("scroll", 260)]),
        ("On any screen, the question mark gives you a few lines of help, and the full guide.",
         [("goto", "#/planner"), ("wait", 0.4), ("tap", "label:Help for this screen"), ("wait", 1.6), ("back",)]),
        ("That is the Fabric Database. Tap a chapter under the video to see any part again.", [("goto", "#/fabrics")]),
    ]},
]

# Spoken form only; subtitles keep the written form.
SAY = [
    ("RFD", "R F D"), ("TPM", "T P M"), ("TFO", "T F O"), ("RPM", "R P M"), ("VATAV", "vuh taav"),
    ("PPI", "P P I"), ("GSM", "G S M"), ("30 days", "thirty days"),
]


def spoken(text):
    s = " " + text + " "
    for a, b in SAY:
        s = s.replace(a, b)
    return s.strip()
