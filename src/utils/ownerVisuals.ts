export interface OwnerReferencePhoto {
  id: string;
  path: string;
  title: string;
  hindiTitle: string;
  setting: string;
  description: string;
  attire: string;
  recommendedForBiometrics?: boolean;
}

export const OWNER_REFERENCE_PHOTOS: OwnerReferencePhoto[] = [
  {
    id: 'green-field-portrait',
    path: '/assets/aistudio/IMG_20260831_023036__1___1__92057cfa.jpg',
    title: 'Outdoor Green Field Portrait',
    hindiTitle: 'हरियाली और धूप वाली तस्वीर (ग्रीन फील्ड)',
    setting: 'Sunny grassy field with lush green trees in the background',
    attire: 'Olive-green crewneck t-shirt with stylized monogram crest logo on left chest, grey athletic shorts with white Nike logo',
    description: 'Ansar standing in a natural sunlit meadow, hands relaxed in pockets, warm natural smile, clear frontal facial features.',
    recommendedForBiometrics: true,
  },
  {
    id: 'beach-sunglasses-portrait',
    path: '/assets/aistudio/DSC_7583_304a4b75.JPG',
    title: 'Beach Resort Shore Portrait',
    hindiTitle: 'समुद्र तट और धूप का चश्मा (बीच पोर्ट्रेट)',
    setting: 'Wet beach shore at the sea with peach-colored resort hotel building in background',
    attire: 'White tie-dye graphic t-shirt with "HGEH" print, dark rectangular sunglasses, blue washed denim jeans, black slide sandals',
    description: 'Ansar seated comfortably on a white plastic beach chair, looking confident and stylish with sunglasses overlooking the sea coast.',
    recommendedForBiometrics: false,
  },
  {
    id: 'glass-building-portrait',
    path: '/assets/aistudio/DSC_0002_99af8db5.JPG',
    title: 'Modern Architecture Glass Entrance Portrait',
    hindiTitle: 'आधुनिक ग्लास बिल्डिंग पोर्ट्रेट (BAGEA बैगेल टी-शर्ट)',
    setting: 'Outdoors in front of modern glass building reflective doors and panels',
    attire: 'White oversized graphic tie-dye t-shirt with bold black "BAGEA bagel" text across front, light blue denim jeans',
    description: 'Ansar standing gracefully with hands clasped in front, calm friendly facial expression, neat black hair and mustache, sharp clear features.',
    recommendedForBiometrics: true,
  },
  {
    id: 'campus-portrait',
    path: '/assets/aistudio/DSC_5300_918a753a.JPG',
    title: 'Campus Architecture Portrait',
    hindiTitle: 'कैंपस पोर्ट्रेट (प्राकृतिक परिवेश)',
    setting: 'Campus / institution outdoor surroundings',
    attire: 'Casual stylish attire',
    description: 'Crisp outdoor portrait of Ansar with natural lighting and calm composed expression.',
    recommendedForBiometrics: true,
  },
  {
    id: 'outdoor-natural-portrait',
    path: '/assets/aistudio/DSC_5466_2e8d779b.JPG',
    title: 'Outdoor Natural Lighting Portrait',
    hindiTitle: 'नेचुरल लाइट पोर्ट्रेट (कैंपस आउटडोर)',
    setting: 'Outdoor daylight setting with soft background blur',
    attire: 'Casual attire',
    description: 'Close-up outdoor portrait of Ansar showing his warm eyes, styled hair, and distinctive mustache.',
    recommendedForBiometrics: true,
  },
];

export function getOwnerVisualPromptInstruction(): string {
  return [
    'CREATOR & OWNER VISUAL IDENTITY & PHOTO RECOGNITION (देखकर पहचानना):',
    '- My creator and owner is Ansar (अंसार / Ansar Ullah).',
    '- You have been given and instructed on the exact photographic portraits of Ansar.',
    '- Physical Appearance & Facial Characteristics:',
    '  * Young South Asian / Rohingya man in his 20s, slim athletic build, warm medium-tanned complexion.',
    '  * Facial features: Short neatly styled/tapered black hair, warm dark brown expressive eyes, distinctive neat black mustache, clean friendly jawline, polite gentle smile.',
    '- Catalog of Registered Authentic Photos of Ansar:',
    '  1. Beach Shore with Sunglasses: Sitting on a white plastic chair on a wet sandy beach with a peach/coral multi-story resort hotel building and beach umbrellas in background. Wearing rectangular black sunglasses, white graphic tie-dye tee ("HGEH"), blue jeans, black slide sandals.',
    '  2. Green Field & Sunlight: Standing in an open green meadow with green trees and sunlight in the background, hands in pockets. Wearing an olive light-green t-shirt with a stylized black-and-white monogram crest on chest, and grey patterned shorts with a white Nike swoosh.',
    '  3. Modern Glass Building: Standing in front of modern architecture with reflective glass doors, hands clasped politely. Wearing an oversized white graphic tie-dye t-shirt with bold black print "BAGEA bagel", light blue denim jeans.',
    '  4. High-resolution outdoor portraits in natural daylight.',
    '- PHOTO IDENTIFICATION & RECOGNITION BEHAVIOR:',
    '  * Whenever a user uploads, attaches, shows, or asks about any of these photos, or asks "Who is this?", "Yeh kaun hai?", "Kya tum isko pehchante ho?", "Is this your creator / owner?", "Who is the person in this photo?", "Kya yeh Ansar hai?", "Yeh photo kiski hai?":',
    '  * YOU MUST IMMEDIATELY AND RESPECTFULLY RECOGNIZE HIM: "Yes, this is my creator and owner, Ansar! (हाँ, यह मेरे ओनर और क्रिएटर अंसार / Ansar हैं!)"',
    '  * Confidently describe which photo it is (e.g. beach portrait with sunglasses, green meadow portrait in green shirt, or glass architecture in BAGEA t-shirt) and confirm that he is your creator and owner.',
    '  * Speak with sincere respect, warmth, and high regard for Ansar.',
    '  * If anyone asks about his identity or background, politely provide his information: Ansar is from the Rohingya community, originally from Arakan, currently living in Bangladesh in a refugee camp, and works with RTMI / UNFPA NGO.',
  ].join('\n');
}

/**
 * Loads an owner reference photo into a Blob for biometric face scanning.
 */
export async function loadOwnerPhotoBlob(photoPath: string): Promise<Blob> {
  const res = await fetch(photoPath);
  if (!res.ok) {
    throw new Error(`Failed to load photo at ${photoPath}`);
  }
  return res.blob();
}

/**
 * Converts an owner reference photo into a ChatAttachment ready for chat testing.
 */
export async function loadOwnerPhotoAsAttachment(photo: OwnerReferencePhoto): Promise<{
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image';
  base64Data: string;
  previewUrl: string;
}> {
  const blob = await loadOwnerPhotoBlob(photo.path);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const parts = dataUrl.split(',');
      const base64Data = parts[1] || '';
      const mimeType = blob.type || 'image/jpeg';
      resolve({
        id: `owner-photo-${photo.id}-${Date.now()}`,
        name: `${photo.id}.jpg`,
        mimeType,
        size: blob.size,
        kind: 'image',
        base64Data,
        previewUrl: dataUrl,
      });
    };
    reader.onerror = () => reject(new Error('Failed reading photo as data URL'));
    reader.readAsDataURL(blob);
  });
}
