/**
 * Static marketing copy. Carried over from legacy/index.html with unverified
 * claims removed (see docs/Phase3_Content_Review.md). Anything here must be
 * something KAAI actually offers.
 */

export const programs = [
  {
    name: "AI@School",
    summary: "Bringing AI education to schools across Kerala with interactive programs.",
  },
  {
    name: "Training",
    summary: "Courses in Python, Data Science, Machine Learning and Generative AI.",
  },
  {
    name: "Internship",
    summary: "Real-world projects with hands-on experience.",
  },
  {
    name: "Projects",
    summary: "Build a portfolio with mini and major AI projects.",
  },
  {
    name: "Workshops",
    summary: "Intensive, skill-focused sessions on current AI technologies.",
  },
  {
    name: "Certifications",
    summary: "Course completion certificates for KAAI training programs.",
  },
] as const;

export const whyKaai = [
  {
    title: "Hands-on learning",
    body: "Project-led training with real AI applications. Build, deploy and show your work.",
  },
  {
    title: "Current technology",
    body: "Courses on today's AI tools and techniques, including LLMs and Generative AI.",
  },
  {
    title: "Learn at your own pace",
    body: "Self-paced video courses you can watch on any device, alongside in-person programs.",
  },
  {
    title: "Pay once, keep access",
    body: "A single payment gives lifetime access to the course you bought, including its future updates.",
  },
  {
    title: "Rooted in Kerala",
    body: "A Trivandrum academy you can visit, call or message — not an anonymous marketplace.",
  },
  {
    title: "Community",
    body: "Join the KAAI WhatsApp community to stay in touch with fellow learners.",
  },
] as const;

export const howItWorks = [
  { title: "Choose a course", body: "Browse the catalog and preview the curriculum." },
  { title: "Pay once", body: "A single secure payment. No subscription." },
  { title: "Get access", body: "Your course unlocks as soon as payment is confirmed." },
  { title: "Learn at your pace", body: "Watch lessons on any device and pick up where you left off." },
  { title: "Return for updates", body: "New and improved lessons in your course are included." },
] as const;

export const topics = [
  { title: "Python programming", body: "The language behind most AI work, from first steps to practical scripts." },
  { title: "Data science", body: "Work with real data: cleaning, analysis and visualisation." },
  { title: "Machine learning", body: "Build, train and evaluate models on practical problems." },
  { title: "Generative AI", body: "Use LLMs and generative tools to build applications." },
] as const;

export const generalFaqs = [
  {
    question: "Is this a subscription?",
    answer:
      "No. Each course is a one-time payment. There are no monthly fees for courses sold with lifetime access.",
  },
  {
    question: "What does lifetime access mean?",
    answer:
      "Once you buy a course you can keep watching it for as long as KAAI runs the platform, under the course access terms shown on each course page.",
  },
  {
    question: "Do I get future updates?",
    answer:
      "Yes. When KAAI adds or improves lessons in a course you own, they appear in your account at no extra cost. Separate new courses, live classes or mentoring are not included unless a course page says so.",
  },
  {
    question: "Do courses include live classes, mentoring or certificates?",
    answer:
      "Self-paced courses are recorded video. Most courses give you a certificate of completion when you finish every lesson; the course page says so. Live sessions and mentoring are only included when the course page says so.",
  },
  {
    question: "Can I watch on my phone?",
    answer: "Yes. Courses play on phones, tablets and computers, and your progress is saved across devices.",
  },
  {
    question: "What if a course isn't right for me?",
    answer: "Refund terms are shown on each course page before you buy.",
  },
] as const;
