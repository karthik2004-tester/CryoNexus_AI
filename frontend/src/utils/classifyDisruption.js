
const disruptionRules = [
  [
    "depot_unavailable",
    /(?:depot|warehouse|cold[- ]storage|hub).{0,30}(?:unavailable|not available|closed|full|no capacity)|(?:unavailable|not available|closed|full|no capacity).{0,30}(?:depot|warehouse|cold[- ]storage|hub)|(?:डिपो|गोदाम).{0,30}(?:बंद|उपलब्ध नहीं|भरा)|(?:ಡಿಪೋ|ಗೋದಾಮು).{0,30}(?:ಲಭ್ಯವಿಲ್ಲ|ಮುಚ್ಚ|ತುಂಬಿ)|(?:டிப்போ|கிடங்கு).{0,30}(?:கிடைக்கவில்லை|மூட|நிரம்பி)|(?:డిపో|గోదాం).{0,30}(?:అందుబాటులో లేదు|మూసి|నిండి)/,
  ],
  [
    "refrigeration_failure",
    /refrigeration failure|cooling failure|compressor failure|reefer failure|freezing failure|unit failure|cold[- ]storage.{0,25}(?:failure|unavailable|not available)|(?:रेफ्रिजरेशन|कूलिंग|शीतलन).{0,25}(?:खराब|विफल|काम नहीं)|(?:ಶೀತಲೀಕರಣ|ಕೂಲಿಂಗ್).{0,25}(?:ವೈಫಲ್ಯ|ಕೆಟ್ಟ|ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ)|(?:குளிரூட்டல்|குளிர்சாதனம்).{0,25}(?:பழுது|செயலிழப்பு|வேலை செய்யவில்லை)|(?:శీతలీకరణ|కూలింగ్).{0,25}(?:వైఫల్యం|పాడైంది|పని చేయడం లేదు)/,
  ],
  [
    "vehicle_breakdown",
    /vehicle breakdown|mechanical breakdown|truck breakdown|vehicle stopped|engine failure|engine has stopped|engine stopped|vehicle failure|broke down|immobilized|cannot move forward|unable to continue|(?:वाहन|गाड़ी|ट्रक).{0,20}(?:खराब|रुक|बंद|बिगड़)|(?:ವಾಹನ|ಟ್ರಕ್).{0,20}(?:ಕೆಟ್ಟು|ನಿಂತು|ಕೆಲಸ ಮಾಡುತ್ತಿಲ್ಲ)|(?:வாகனம்|லாரி).{0,20}(?:பழுது|நின்று|செயலிழந்த)|(?:వాహనం|ట్రక్).{0,20}(?:చెడిపోయి|ఆగిపోయి|పాడైంది)/,
  ],
  [
    "battery_drop",
    /battery failure|battery drop|low battery|power failure|power drop|low power|(?:बैटरी|पावर).{0,20}(?:कम|खत्म|खराब)|(?:ಬ್ಯಾಟರಿ|ವಿದ್ಯುತ್).{0,20}(?:ಕಡಿಮೆ|ಖಾಲಿ|ವೈಫಲ್ಯ)|(?:பேட்டரி|மின்சாரம்).{0,20}(?:குறைவு|தீர்ந்த|பழுது)|(?:బ్యాటరీ|విద్యుత్).{0,20}(?:తక్కువ|ఖాళీ|వైఫల్యం)/,
  ],
  [
    "route_blockage",
    /\bblockage\b[^.!?]{0,50}\b(?:road|route|corridor|highway|lane)\b|\b(?:road|route|corridor|highway|lane)\b[^.!?]{0,50}\bblockage\b|road block|road blockage|blocked road|route blockage|traffic jam|highway.{0,25}(?:blocked|obstructed)|block(?:ed|ing)?(?: one)? lane|lane.{0,20}(?:blocked|obstructed)|(?:सड़क|रास्ता|हाईवे).{0,20}(?:बंद|जाम|अवरुद्ध|रुका)|(?:ರಸ್ತೆ|ಹೆದ್ದಾರಿ).{0,20}(?:ಮುಚ್ಚ|ತಡೆ|ಜಾಮ್|ನಿಂತು)|(?:சாலை|நெடுஞ்சாலை).{0,20}(?:தடை|மூட|நெரிசல்|நின்று)|(?:రోడ్డు|రహదారి|హైవే).{0,20}(?:మూసి|అడ్డంకి|జామ్|నిలిచి)/,
  ],
  [
    "temperature_rise",
    /(?:temperature|temp).{0,25}(?:rise|rising|increas(?:e|ed|ing)|above|exceed(?:s|ed)?|high|excursion|unsafe)|(?:rise|rising|increas(?:e|ed|ing)|above|exceed(?:s|ed)?|high|excursion|unsafe).{0,25}(?:temperature|temp)|hot|warm|overheating|spoil(?:age|ed)?|तापमान.{0,20}(?:बढ़|ज्यादा|गर्म)|(?:तಾಪಮಾನ|ಉಷ್ಣಾಂಶ).{0,20}(?:ಏರ|ಹೆಚ್ಚು|ಬಿಸಿ)|வெப்பநிலை.{0,20}(?:உயர|அதிக|சூட)|(?:ఉష్ణోగ్రత|టెంపరేచర్).{0,20}(?:పెరిగ|ఎక్కువ|వేడ)/
  ],
  [
    "shipment_delay",
    /actual delay|shipment delayed|shipment is delayed|delivery delayed|delivery is delayed|delayed by|running late|arriving late|late arrival|standstill|jam|stuck|देरी|विलंब|फंसा|(?:ವಿಳಂಬ|ತಡ|ಸಿಕ್ಕಿ)|(?:தாமதம்|சிக்கி|நின்று)|(?:ఆలస్యం|చిక్కి|ఆగిపోయి)/,
  ],
];

const routeBlockageRule = disruptionRules.find(
  ([type]) => type === "route_blockage"
);

// Checks whether a matching disruption is negated in its sentence/clause.
export function hasNonNegatedMatch(description, pattern) {
  const text = description.toLowerCase();
  const matcher = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`
  );

  let match;

  while ((match = matcher.exec(text)) !== null) {
    const before = text.slice(0, match.index);
    const boundaries = [
      before.lastIndexOf("."),
      before.lastIndexOf(";"),
      before.lastIndexOf("!"),
      before.lastIndexOf("?"),
      before.lastIndexOf(" but "),
      before.lastIndexOf(" however "),
      before.lastIndexOf(" although "),
      before.lastIndexOf(" whereas "),
    ];
    const clauseStart = Math.max(...boundaries) + 1;
    const prefix = text.slice(clauseStart, match.index);

    if (!/\b(?:no|not|without|never|neither)\b/i.test(prefix)) {
      return true;
    }

    if (match[0].length === 0) {
      matcher.lastIndex++;
    }
  }

  return false;
}

export function hasRouteBlockage(description) {
  return Boolean(
    typeof description === "string" &&
      routeBlockageRule &&
      hasNonNegatedMatch(description, routeBlockageRule[1])
  );
}

export function classifyDisruption(description) {
  if (typeof description !== "string") return null;

  if (hasRouteBlockage(description)) return "route_blockage";

  const text = description.toLowerCase();

  return (
    disruptionRules.find(([type, pattern]) => {
      if (type === "route_blockage") return false;

      if (type === "shipment_delay" || type === "vehicle_breakdown") {
        return hasNonNegatedMatch(text, pattern);
      }

      return pattern.test(text);
    })?.[0] || null
  );
}
