import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { supabase } from './supabase';

export async function uploadPostImage(localUri: string, userId: string, index: number): Promise<string> {
  const imageRef = await ImageManipulator.manipulate(localUri)
    .resize({ width: 1200 })
    .renderAsync();
  const compressed = await imageRef.saveAsync({ compress: 0.75, format: SaveFormat.JPEG });

  const response = await fetch(compressed.uri);
  const blob = await response.blob();
  if (compressed.uri.startsWith('blob:')) URL.revokeObjectURL(compressed.uri);

  const canvas = (imageRef as any).canvas as HTMLCanvasElement | undefined;
  if (canvas) { canvas.width = 0; canvas.height = 0; }

  const fileName = `${userId}/${Date.now()}_${index}.jpg`;
  const { error } = await supabase.storage
    .from('post-images')
    .upload(fileName, blob, { contentType: 'image/jpeg', upsert: false });

  if (error) throw new Error(`画像${index + 1}: ${error.message}`);

  const { data: urlData } = supabase.storage.from('post-images').getPublicUrl(fileName);
  return urlData.publicUrl;
}

export async function uploadPostImages(
  localUris: string[],
  userId: string,
  onProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const urls: string[] = [];
  for (let i = 0; i < localUris.length; i++) {
    urls.push(await uploadPostImage(localUris[i], userId, i));
    onProgress?.(i + 1, localUris.length);
  }
  return urls;
}
