import * as DocumentPicker from 'expo-document-picker';
import { supabase } from '@/lib/supabase';

export type ListingPhoto = {
  name: string;
  path: string;
  mimeType: string;
  size: number | null;
  uploadedAt: string;
};

// Listings need at least MIN_PHOTOS photos before they can be submitted.
export const MIN_PHOTOS = 5;
export const MAX_PHOTOS = 12;

const cleanName = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(-120);

// Photos live in the public listing-photos bucket so buyers can see them.
// File names include the seller's and draft's random ids.
export const photoUrl = (path: string) => {
  if (!supabase) return '';
  return supabase.storage.from('listing-photos').getPublicUrl(path).data.publicUrl;
};

export const uploadListingPhotos = async (listingRef: string, existingCount: number): Promise<ListingPhoto[]> => {
  if (!supabase) throw new Error('VaultKey is not connected to Supabase.');
  const room = MAX_PHOTOS - existingCount;
  if (room <= 0) throw new Error(`You can add up to ${MAX_PHOTOS} photos.`);

  const picked = await DocumentPicker.getDocumentAsync({
    type: 'image/*',
    copyToCacheDirectory: true,
    multiple: true,
  });
  if (picked.canceled) return [];

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) throw new Error('Sign in before uploading photos.');

  const uploaded: ListingPhoto[] = [];
  for (const asset of picked.assets.slice(0, room)) {
    if (asset.size && asset.size > 10 * 1024 * 1024) throw new Error('Each photo must be 10 MB or smaller.');
    const path = `${userData.user.id}/${listingRef}/${Date.now()}-${uploaded.length}-${cleanName(asset.name)}`;
    const body = asset.file ?? await fetch(asset.uri).then((response) => response.arrayBuffer());
    if (!body) throw new Error('A selected photo could not be read.');
    const { error } = await supabase.storage.from('listing-photos').upload(path, body, {
      contentType: asset.mimeType ?? 'image/jpeg',
      upsert: false,
    });
    if (error) throw new Error(error.message);
    uploaded.push({
      name: asset.name,
      path,
      mimeType: asset.mimeType ?? 'image/jpeg',
      size: asset.size ?? null,
      uploadedAt: new Date().toISOString(),
    });
  }
  return uploaded;
};

export const removeListingPhoto = async (path: string) => {
  if (!supabase) return;
  await supabase.storage.from('listing-photos').remove([path]);
};
