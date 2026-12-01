import { NextRequest, NextResponse } from 'next/server';
import { drive as googleDrive } from '@googleapis/drive';
import { requireAuth } from '@/lib/auth-guard';
import { getTeamMemberIds, getScope } from '@/lib/permissions';
import { supabaseAdmin } from '@/lib/db/supabase-server';
import { getGoogleWorkspaceCached, logGoogleFailure } from '@/lib/google-workspace';
import { thumbWidthFor } from '@/lib/photo-thumb';
import { canReadDriveFile, DRIVE_FEATURE_ACCESS, DRIVE_UPLOAD_LIMIT, isDriveFeature } from '@/lib/google-workspace-security';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request);
  if (auth.response) { console.warn('Drive file refused', { reason: `auth-${auth.response.status}` }); return auth.response; }
  const { id } = await context.params;
  if (!/^[a-zA-Z0-9_-]{10,200}$/.test(id)) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
  try {
    const workspace = await getGoogleWorkspaceCached();
    const drive = googleDrive({ version: 'v3', auth: workspace.auth });
    // Ask for the file's details and its bytes together; the bytes are only sent once access is confirmed below.
    const metadataRequest = drive.files.get({ fileId: id, fields: 'id,name,mimeType,size,appProperties,trashed', supportsAllDrives: true });
    const contentRequest = drive.files.get({ fileId: id, alt: 'media', supportsAllDrives: true }, { responseType: 'arraybuffer' });
    contentRequest.catch(() => undefined);
    const metadata = await metadataRequest;
    const properties = metadata.data.appProperties;
    let teamIds: string[] = [];
    if (properties && isDriveFeature(properties.feature) && DRIVE_FEATURE_ACCESS[properties.feature].some((key) => getScope(auth.user, key) === 'TEAM')) {
      const { data, error } = await supabaseAdmin.from('users').select('id,reports_to_id,reports_to_ids');
      if (error) throw new Error('Team authorization is unavailable.');
      teamIds = await getTeamMemberIds(auth.user.id, data || []);
    }
    // Say why a photo is refused (no names or ids), so a broken photo can be traced in the logs.
    const refusal = metadata.data.trashed ? 'trashed' : !properties ? 'no-app-properties' : properties.app !== 'bb-analytics' ? 'other-app'
      : !canReadDriveFile(auth.user, properties, teamIds) ? `no-access:${properties.feature}` : Number(metadata.data.size) > DRIVE_UPLOAD_LIMIT ? 'too-large' : '';
    if (refusal) { console.warn('Drive file refused', { reason: refusal }); return NextResponse.json({ error: 'Not found.' }, { status: 404 }); }
    const content = await contentRequest;
    let bytes = Buffer.from(content.data as ArrayBuffer);
    let mimeType = metadata.data.mimeType || 'application/octet-stream';
    const isPicture = ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType);
    const inline = request.nextUrl.searchParams.get('download') !== '1' && isPicture;
    // ?w=320|640|960 sends a small copy for tiles, so a grid of photos does not download every full photo.
    const width = inline ? thumbWidthFor(request.nextUrl.searchParams.get('w')) : null;
    if (width) {
      try {
        const { default: sharp } = await import('sharp');
        bytes = await sharp(bytes).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 72, mozjpeg: true }).toBuffer() as Buffer<ArrayBuffer>;
        mimeType = 'image/jpeg';
      } catch (error) {
        // A copy that cannot be made is not worth failing the photo for; send the original.
        console.warn('Drive photo resize failed', { message: error instanceof Error ? error.message.slice(0, 120) : 'unknown' });
      }
    }
    return new NextResponse(new Uint8Array(bytes), { headers: {
      'Content-Type': mimeType,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(metadata.data.name || 'download')}`,
      // Saved photos never change, so the browser may keep its own copy for a day (never shared between accounts: the
      // cache is private to this browser and tied to the sign-in cookie). Opening a photo that is already on screen is then instant.
      'Cache-Control': 'private, max-age=86400', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    } });
  } catch (error) {
    logGoogleFailure('file read', error);
    console.warn('Drive file read error', { message: error instanceof Error ? error.message.slice(0, 160) : 'unknown' });
    return NextResponse.json({ error: 'File is unavailable or access was denied.' }, { status: 404 });
  }
}
