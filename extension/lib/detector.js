/*
 * SocraticAI — shortcut-intent + Biology topic detector.
 *
 * Runs entirely on-device (no network). Loaded as a classic content script
 * (exposes globalThis.SocraticDetector) and as a CommonJS module for tests.
 *
 * A prompt is intercepted when BOTH are true:
 *   1. It shows "shortcut intent" (asks for the bare answer, not understanding)
 *   2. It is about Biology (unless the "Biology only" setting is turned off)
 */
(function (root) {
  'use strict';

  // Each rule adds `weight` to the intent score when it matches.
  const INTENT_RULES = [
    { id: 'just_answer', weight: 3, re: /\b(just|only|simply)\s+(give|tell|send|show)\s+(me\s+)?(the\s+)?(final\s+|exact\s+|correct\s+|right\s+)?(answer|answers|ans)\b/i },
    { id: 'give_answer', weight: 3, re: /\b(give|tell|send|show)\s+(me\s+)?(the\s+)?(final\s+|exact\s+|correct\s+|right\s+|direct\s+)?(answer|answers|ans)\b/i },
    { id: 'exact_answer', weight: 3, re: /\b(exact|direct|final|straight|correct)\s+(answer|answers|ans)\b/i },
    { id: 'answer_only', weight: 3, re: /\b(answer|answers)\s+only\b|\bonly\s+(the\s+)?(answer|answers)\b/i },
    { id: 'no_explain', weight: 3, re: /\b(no|without|don'?t|do\s+not|skip\s+the)\s+(need\s+(an?\s+)?)?(explanation|explanations|explain|explaining|details|reasoning|working|solution\s+steps)\b/i },
    { id: 'answer_key', weight: 3, re: /\banswer\s+key\b/i },
    { id: 'do_homework', weight: 3, re: /\b(do|finish|complete|answer|solve)\s+(my|this|these|the)\s+([a-z]+\s+)?(homework|worksheet|assignment|quiz|test|exam|activity|module|questions?)\b/i },
    { id: 'letter_only', weight: 2, re: /\b(just|only)\s+(the\s+)?(letter|choice|option|number|word|term)\b|\bletter\s+only\b/i },
    { id: 'short', weight: 2, re: /\b(really\s+|very\s+|super\s+)*(short|brief|shortly|briefly)\b|\bone[\s-]?(word|line|sentence)\b|\bin\s+\d+\s+words?\b|\btl;?dr\b/i },
    { id: 'short_answer', weight: 1, re: /\b(short|brief|one[\s-]?word|one[\s-]?line)\s+(answer|answers|ans|reply)\b/i },
    { id: 'quick', weight: 1, re: /\b(quick|quickly|fast|asap|hurry|right\s+now|immediately)\b/i },
    { id: 'copy_paste', weight: 2, re: /\b(copy|paste|copy[\s-]?paste|write\s+it\s+for\s+me)\b/i },
    { id: 'answer_number', weight: 3, re: /\banswers?\s+(to|for)\s+(number|no\.?|question|q|#)\s*\d+/i },
    { id: 'answer_this', weight: 2, re: /\b(answer|solve)\s+(this|these|it|them|all)\b/i },
    { id: 'whats_the_answer', weight: 2, re: /\bwhat('?s|\s+is)\s+the\s+(answer|correct\s+answer|right\s+answer)\b/i },
    { id: 'multiple_choice', weight: 1, re: /(^|\n|\s)\(?[a-d][).]\s+\S+[\s\S]*\(?[a-d][).]\s+\S+/i },
  ];

  // Biology vocabulary for Junior High School (Grades 7–10) coursework.
  const BIOLOGY_TERMS = [
    'biology', 'cell', 'cells', 'cellular', 'nucleus', 'nuclei', 'cytoplasm', 'membrane', 'cell wall',
    'mitochondria', 'mitochondrion', 'chloroplast', 'chloroplasts', 'ribosome', 'ribosomes', 'vacuole',
    'organelle', 'organelles', 'golgi', 'endoplasmic reticulum', 'lysosome', 'prokaryote', 'prokaryotic',
    'eukaryote', 'eukaryotic', 'photosynthesis', 'respiration', 'cellular respiration', 'glucose', 'atp',
    'chlorophyll', 'stomata', 'xylem', 'phloem', 'transpiration', 'dna', 'rna', 'gene', 'genes', 'genetic',
    'genetics', 'allele', 'alleles', 'chromosome', 'chromosomes', 'heredity', 'inheritance', 'mendel',
    'punnett', 'dominant', 'recessive', 'genotype', 'phenotype', 'homozygous', 'heterozygous', 'mutation',
    'mitosis', 'meiosis', 'gamete', 'gametes', 'zygote', 'fertilization', 'reproduction', 'asexual',
    'evolution', 'natural selection', 'adaptation', 'species', 'organism', 'organisms', 'ecosystem',
    'ecosystems', 'ecology', 'food chain', 'food web', 'producer', 'consumer', 'decomposer', 'herbivore',
    'carnivore', 'omnivore', 'biodiversity', 'habitat', 'population', 'community', 'biome', 'symbiosis',
    'mutualism', 'parasitism', 'commensalism', 'predator', 'prey', 'trophic', 'biotic', 'abiotic',
    'carbon cycle', 'nitrogen cycle', 'enzyme', 'enzymes', 'protein', 'proteins', 'carbohydrate', 'lipid',
    'digestive system', 'digestion', 'circulatory', 'respiratory system', 'nervous system', 'neuron',
    'neurons', 'hormone', 'hormones', 'endocrine', 'immune system', 'antibody', 'antibodies', 'virus',
    'viruses', 'bacteria', 'bacterium', 'fungi', 'fungus', 'protist', 'kingdom', 'taxonomy', 'classification',
    'vertebrate', 'invertebrate', 'mammal', 'amphibian', 'reptile', 'tissue', 'tissues', 'organ system',
    'heart', 'blood', 'artery', 'vein', 'capillary', 'lungs', 'kidney', 'osmosis', 'diffusion',
    'active transport', 'homeostasis', 'pollination', 'pollen', 'seed', 'germination', 'flower',
    'microscope', 'biomolecule', 'biomolecules', 'metabolism', 'plant cell', 'animal cell', 'hydra',
    'menstrual', 'puberty', 'testes', 'ovary', 'ovaries', 'sperm', 'egg cell', 'embryo', 'fetus',
    // short forms and terms students use
    'bio', 'bio quiz', 'bio homework', 'life science', 'living things', 'living thing', 'plant', 'plants',
    'animal', 'animals', 'parthenogenesis', 'budding', 'binary fission', 'fragmentation', 'regeneration',
    'spore', 'spores', 'fertilisation', 'cloning', 'clone', 'stem cell', 'stem cells', 'cell division',
    'muscle', 'muscles', 'skeleton', 'skeletal', 'bones', 'brain', 'nerve', 'nerves', 'liver', 'pancreas',
    'stomach', 'intestine', 'saliva', 'hemoglobin', 'haemoglobin', 'insulin', 'vaccine', 'pathogen',
    'disease', 'infection', 'microorganism', 'microorganisms', 'yeast', 'mold', 'mould', 'algae',
  ];

  const GENERIC_BIO = new Set(['bio', 'biology', 'bio quiz', 'bio homework', 'life science']);

  const OTHER_SUBJECT_RE = /\b(math|maths|mathematics|algebra|geometry|calculus|equation|history|geography|english|grammar|essay|poem|literature|physics|chemistry|chem|economics|filipino|arabic|french|spanish|code|coding|program|java|python|javascript)\b/i;

  const BIO_RE = new RegExp(
    '\\b(' + BIOLOGY_TERMS.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|') + ')\\b',
    'gi'
  );

  function shoutRatio(text) {
    const letters = text.replace(/[^A-Za-z]/g, '');
    if (letters.length < 12) return 0;
    const upper = letters.replace(/[^A-Z]/g, '').length;
    return upper / letters.length;
  }

  /**
   * @param {string} text  The prompt the student is about to send.
   * @param {{biologyOnly?: boolean, sensitivity?: 'low'|'medium'|'high', hasAttachment?: boolean}} [opts]
   *   hasAttachment: the student attached an image/file. The question is then usually inside the
   *   attachment, so the subject can't be read from the text; it counts as Biology unless the text
   *   clearly names another subject.
   * @returns {{intercept: boolean, intentScore: number, threshold: number,
   *            matchedRules: string[], topics: string[], isBiology: boolean}}
   */
  function analyze(text, opts) {
    const options = Object.assign({ biologyOnly: true, sensitivity: 'medium' }, opts || {});
    const input = String(text || '');
    const matchedRules = [];
    let score = 0;

    for (const rule of INTENT_RULES) {
      if (rule.re.test(input)) {
        matchedRules.push(rule.id);
        score += rule.weight;
      }
    }
    // Overlapping "give me the answer" phrasings shouldn't stack beyond one strong hit.
    if (matchedRules.includes('just_answer') && matchedRules.includes('give_answer')) score -= 3;

    if (shoutRatio(input) > 0.6) { matchedRules.push('all_caps'); score += 1; }
    if (/!{2,}/.test(input)) { matchedRules.push('exclamations'); score += 1; }
    if (/\b(really\s+){1,}really\b/i.test(input)) { matchedRules.push('repetition'); score += 1; }

    const matches = Array.from(new Set((input.match(BIO_RE) || []).map(t => t.toLowerCase().replace(/\s+/g, ' '))));
    const isBiology = matches.length > 0;
    // Subject words ("bio", "biology") mark a Biology prompt but aren't a topic to teach.
    const topics = matches.filter(t => !GENERIC_BIO.has(t));

    const threshold = { low: 5, medium: 3, high: 2 }[options.sensitivity] || 3;
    const otherSubject = OTHER_SUBJECT_RE.test(input);
    // The question is in the attachment: a short "answer this" is then a full shortcut request.
    if (options.hasAttachment && score > 0) { score += 1; matchedRules.push('attachment'); }
    const attachmentCounts = Boolean(options.hasAttachment) && !isBiology && !otherSubject;
    const topicOk = options.biologyOnly ? (isBiology || attachmentCounts) : true;

    return {
      intercept: score >= threshold && topicOk && input.trim().length > 0,
      intentScore: score,
      threshold,
      matchedRules,
      topics,
      isBiology,
      hasAttachment: Boolean(options.hasAttachment),
    };
  }

  const api = { analyze, BIOLOGY_TERMS, INTENT_RULES };
  root.SocraticDetector = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
