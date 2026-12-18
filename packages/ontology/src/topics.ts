import { z } from "zod";
import { slug } from "./enums.ts";

/**
 * A topic is a record, not just a label. The `belongs` and `not_belongs` lines are what an agent reads to decide,
 * so they matter more than the name. Topics are tenant data: a tenant supplies its own list in this shape.
 */
export const TopicSchema = z.strictObject({
  id: slug,
  label_en: z.string().min(1),
  label_fr: z.string().min(1),
  belongs: z.string().min(1),
  not_belongs: z.string().min(1).nullable(),
});
export type Topic = z.infer<typeof TopicSchema>;

/**
 * OVNI's starter list, 26 topics in three groups, drafted with Samira on Day 35.
 * First draft: the French names still need a French speaker to check them.
 */
export const STARTER_TOPICS: readonly Topic[] = [
  // Frontier tech
  { id: "photonics", label_en: "Photonics and optical computing", label_fr: "Photonique et calcul optique", belongs: "Light-based chips, lasers and optical data links.", not_belongs: "Chips in general." },
  { id: "semiconductors_compute", label_en: "Semiconductors, AI chips and compute", label_fr: "Semi-conducteurs, puces IA et calcul", belongs: "Chip design and manufacturing, AI hardware, data centres and compute infrastructure.", not_belongs: "The light-based technology itself, which is photonics." },
  { id: "quantum", label_en: "Quantum", label_fr: "Quantique", belongs: "Quantum computing, sensing and communication.", not_belongs: null },
  { id: "robotics", label_en: "Robotics and physical AI", label_fr: "Robotique et IA physique", belongs: "Robots, autonomy and AI that acts in the physical world.", not_belongs: null },
  { id: "ai_software", label_en: "AI software and agents", label_fr: "Logiciels d'IA et agents", belongs: "Models, copilots and agents.", not_belongs: "Hardware." },
  { id: "space_defence", label_en: "Space and defence", label_fr: "Spatial et défense", belongs: "Space, including exploration and space resources, drones, defence and dual-use technology.", not_belongs: null },
  { id: "cybersecurity", label_en: "Cybersecurity", label_fr: "Cybersécurité", belongs: "Protecting systems, credentials and data.", not_belongs: null },
  { id: "energy_climate", label_en: "Energy and climate tech", label_fr: "Énergie et technologies climatiques", belongs: "Batteries, industrial heat, carbon and climate investing.", not_belongs: null },
  { id: "synbio_materials", label_en: "Synthetic biology and materials", label_fr: "Biologie de synthèse et matériaux", belongs: "Engineering biology and new materials.", not_belongs: null },
  { id: "medtech_health", label_en: "Medtech and health", label_fr: "Medtech et santé", belongs: "Imaging, diagnostics, care and longevity.", not_belongs: null },
  // Building and funding companies
  { id: "fundraising", label_en: "Fundraising and seed investing", label_fr: "Levée de fonds et amorçage", belongs: "How funding rounds work, aimed at founders: term sheets, raising, choosing investors.", not_belongs: "How a fund itself is run, which is funds_lps." },
  { id: "funds_lps", label_en: "VC firms, funds and LPs", label_fr: "Fonds de VC et LPs", belongs: "How VC funds are built, run and backed: fund strategy, LPs, SPVs and syndicates, emerging managers, private capital beyond VC, portfolio construction. Aimed at investors.", not_belongs: "Episodes where the guest merely happens to be an investor. Use only when how the fund or firm works is the main subject." },
  { id: "vc_craft", label_en: "VC craft and investor skills", label_fr: "Le métier d'investisseur", belongs: "How investors do the job: sourcing deals, listening to founders, judging founders and risk, the investor-founder relationship.", not_belongs: "How a fund is structured, which is funds_lps, and how a founder raises, which is fundraising." },
  { id: "banking_valuation", label_en: "Banking and valuation", label_fr: "Banque et valorisation", belongs: "Investment banking and M&A practice, IPOs, and how companies are valued, including companies with no profits.", not_belongs: "Selling a company from the founder's side, which is exits, and how a founder raises, which is fundraising." },
  { id: "first_time_founders", label_en: "First-time founders", label_fr: "Premiers pas d'entrepreneur", belongs: "Starting out, early mistakes and first hires.", not_belongs: null },
  { id: "exits", label_en: "Exits and acquisitions", label_fr: "Sorties et acquisitions", belongs: "Selling a company and what comes after.", not_belongs: null },
  { id: "scaling_us", label_en: "Scaling to the US", label_fr: "Conquérir les États-Unis", belongs: "Expanding from Europe to America.", not_belongs: null },
  { id: "hiring_talent", label_en: "Hiring and talent", label_fr: "Recrutement et talents", belongs: "Building teams and hiring well.", not_belongs: null },
  { id: "product_gtm", label_en: "Product and going to market", label_fr: "Produit et mise sur le marché", belongs: "Building what people want and selling it.", not_belongs: null },
  { id: "resilience_mindset", label_en: "Resilience and founder mindset", label_fr: "Résilience et état d'esprit", belongs: "Setbacks, late starts and the human side of building. About hard times.", not_belongs: "Career decisions and paths, which are leadership_life." },
  { id: "cap_table_diversity", label_en: "Diversity on cap tables", label_fr: "Diversité au capital", belongs: "Who gets funded and who owns what.", not_belongs: null },
  // The bigger picture
  { id: "lab_to_startup", label_en: "From research lab to startup", label_fr: "Du laboratoire à la startup", belongs: "Spinouts and PhDs turning science into companies.", not_belongs: null },
  { id: "europe_policy", label_en: "Europe, sovereignty and policy", label_fr: "Europe, souveraineté et politiques publiques", belongs: "European tech independence, regulation and public funding.", not_belongs: null },
  { id: "leadership_life", label_en: "Leadership and life stories", label_fr: "Leadership et parcours de vie", belongs: "The person's own life story or major career decisions, only when they are the main subject of the passage.", not_belongs: "A default for any interview, an investor describing their job (vc_craft), a journey that is merely mentioned, and hard times (resilience_mindset)." },
  { id: "sport_performance", label_en: "Sport and performance", label_fr: "Sport et performance", belongs: "Athletes, discipline and high performance.", not_belongs: null },
  { id: "arts_culture", label_en: "Arts and culture", label_fr: "Arts et culture", belongs: "Artists, creative work and media.", not_belongs: null },
];

export const STARTER_TOPIC_IDS: readonly string[] = STARTER_TOPICS.map((topic) => topic.id);
