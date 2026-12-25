export interface ChatAppearance {
  backgroundId: string;
  updatedBy: string;
  updatedAt: Date;
  revision: number;
}

export const appearanceFields = {
  backgroundId: String,
  updatedBy: String,
  updatedAt: Date,
  revision: Number,
};
